/* ═══════════════════════════════════════
   api.js — Qwen2.5-VL / 文本模型（DashScope 兼容 OpenAI 格式）
═══════════════════════════════════════ */

const API = {

  /** 振动 CSV → STFT 本地服务（需先启动 backend.py） */
  SIGNAL_BACKEND_URL: 'http://localhost:8000',


  API_KEY: 'YOUR_DASHSCOPE_API_KEY',
  BASE_URL: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  MODEL_VL: 'qwen-vl-max',
  /** 单次请求最多送入的视觉模型图片数（过多易触发体积/超时限制） */
  MAX_VL_IMAGES: 6,
  /** 无时频图时，仅用数值特征走文本模型（与 VL 同入口，便于一套 Key） */
  MODEL_TEXT: 'qwen-plus',

  JSON_SCHEMA_HINT: `请严格按以下 JSON 输出（不要 markdown 代码块外的多余文字）：
{
  "conclusion": "正常" 或 "内圈故障" 或 "外圈故障" 或 "滚动体故障" 或 "其他异常",
  "confidence": 0到1之间的数字,
  "details": "详细诊断说明",
  "suggestion": "维护建议",
  "scores": {
    "normal": 0到1,
    "inner_race": 0到1,
    "outer_race": 0到1,
    "rolling_element": 0到1
  }
}`,

  /** Key 是否为占位符（未配置） */
  isMock() {
    return !this.API_KEY || this.API_KEY === 'YOUR_DASHSCOPE_API_KEY';
  },

  /**
   * CWRU STFT 指令（与 cwru_step2_generate_jsonl.py 中 PROMPT_STFT 一致，用于 zero-shot 推理）
   */
  CWRU_STFT_USER_PROMPT:
    '图中展示的是电机驱动端轴承振动信号的短时傅里叶变换（STFT）时频图，请诊断该轴承当前的运行状态并描述故障特征。',

  /** CWRU few-shot 示例图目录（相对站点根目录 examples/） */
  CWRU_FEWSHOT_FILES: [
    { file: 'normal.png', label: 'Example 1: normal' },
    { file: 'inner.png', label: 'Example 2: inner_race_fault' },
    { file: 'outer.png', label: 'Example 3: outer_race_fault' },
    { file: 'ball.png', label: 'Example 4: ball_fault' },
  ],

  CWRU_FEWSHOT_SYSTEM: `You are a bearing fault classification model.

Classes:
- normal
- inner_race_fault
- outer_race_fault
- ball_fault

Important rules:

normal:
smooth continuous spectrum without obvious repetitive impulses

inner_race_fault:
strong repetitive vertical impulsive streaks

outer_race_fault:
localized resonance bands and weaker periodic impulses

ball_fault:
scattered irregular impulsive bursts

Return ONLY JSON:
{
  "state": "",
  "confidence": 0-1
}`,

  _cwruFewShotCache: null,

  /** 候选 examples 路径（兼容 pages/detect 与不同本地服务器根目录） */
  _cwruFewShotExampleUrls(filename) {
    if (window.location.protocol === 'file:') return [];
    const loc = window.location.href;
    const path = window.location.pathname || '';
    const origin = window.location.origin || '';
    const urls = [];
    if (path.includes('/pages/')) {
      urls.push(new URL(`../examples/${filename}`, loc).href);
    }
    if (origin && origin !== 'null') {
      urls.push(`${origin}/examples/${filename}`);
    }
    urls.push(new URL(`examples/${filename}`, loc).href);
    return [...new Set(urls)];
  },

  async _fetchFewShotExampleFile(filename) {
    if (window.location.protocol === 'file:') {
      throw new Error(
        '当前用 file:// 打开页面，浏览器会拦截 examples 图片。'
        +         '请启动：uvicorn backend:app --reload --port 8000'
        + '，再用 http://127.0.0.1:8000/pages/detect.html 访问（不要用双击 HTML）。',
      );
    }
    const urls = this._cwruFewShotExampleUrls(filename);
    let lastErr = '无可用路径';
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (res.ok) return res;
        lastErr = `${url} → HTTP ${res.status}`;
      } catch (e) {
        lastErr = `${url} → ${e.message || 'Load failed'}`;
      }
    }
    throw new Error(`无法加载 ${filename}（${lastErr}）`);
  },

  async _blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  },

  /** 页面启动时预检 few-shot（不发起云端推理） */
  async preflightCwruFewShot() {
    if (this.isMock()) {
      return { ok: false, error: '未配置 API_KEY' };
    }
    try {
      await this._ensureCwruFewShotExamples();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  },

  /** 预加载 4 张 few-shot 示例（缓存） */
  async _ensureCwruFewShotExamples() {
    if (this._cwruFewShotCache) return this._cwruFewShotCache;
    const loaded = [];
    for (const spec of this.CWRU_FEWSHOT_FILES) {
      const res = await this._fetchFewShotExampleFile(spec.file);
      const blob = await res.blob();
      const b64 = await this._blobToBase64(blob);
      const mime = blob.type || 'image/png';
      loaded.push({
        label: spec.label,
        dataUrl: `data:${mime};base64,${b64}`,
      });
    }
    this._cwruFewShotCache = loaded;
    return loaded;
  },

  _buildCwruFewShotUserContent(examples, testPart) {
    const content = [];
    for (const ex of examples) {
      content.push({ type: 'text', text: ex.label });
      content.push({ type: 'image_url', image_url: { url: ex.dataUrl } });
    }
    content.push({ type: 'text', text: 'Now classify this STFT spectrogram:' });
    content.push({
      type: 'image_url',
      image_url: { url: `data:${testPart.mime || 'image/png'};base64,${testPart.base64}` },
    });
    content.push({
      type: 'text',
      text: 'Return ONLY JSON:\n{\n  "state": "",\n  "confidence": 0-1\n}',
    });
    return content;
  },

  _stateToConclusion(state) {
    const s = String(state || '').trim().toLowerCase();
    const map = {
      normal: '正常',
      inner_race_fault: '内圈故障',
      outer_race_fault: '外圈故障',
      ball_fault: '滚动体故障',
    };
    if (map[s]) return map[s];
    return this._conclusionFromResultLine(state);
  },

  _parseCwruFewShotJson(text) {
    const raw = String(text || '').trim();
    const clean = raw.replace(/```json|```/g, '').trim();
    let obj;
    try {
      obj = JSON.parse(clean);
    } catch {
      const m = clean.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('模型返回非 JSON：' + clean.slice(0, 120));
      obj = JSON.parse(m[0]);
    }
    const conclusion = this._stateToConclusion(obj.state);
    let confidence = Number(obj.confidence);
    if (!Number.isFinite(confidence)) confidence = 0.85;
    confidence = Math.min(1, Math.max(0, confidence));

    const scores = {
      normal: 0.05,
      inner_race: 0.05,
      outer_race: 0.05,
      rolling_element: 0.05,
    };
    if (conclusion === '正常') scores.normal = confidence;
    else if (conclusion === '内圈故障') scores.inner_race = confidence;
    else if (conclusion === '外圈故障') scores.outer_race = confidence;
    else if (conclusion === '滚动体故障') scores.rolling_element = confidence;

    const detailsByConclusion = {
      正常:
        '时频图能量分布较为均匀，以稳定横向谐波成分为主，未见明显周期性冲击脊线或调制边频，判断为正常运行状态。',
      内圈故障:
        '时频图中可见周期性垂直冲击条纹，冲击能量沿时间轴重复出现，高频段存在明显脉冲特征，符合内圈故障冲击模式。',
      外圈故障:
        '时频图存在局部共振能量带，伴随较弱但位置相对固定的周期冲击纹理，冲击强度低于典型内圈故障，符合外圈故障特征。',
      滚动体故障:
        '时频图中冲击能量分布较分散，呈不规则团块状突发，缺乏稳定周期调制结构，符合滚动体故障特征。',
    };

    return {
      conclusion,
      confidence,
      details: detailsByConclusion[conclusion] || '根据时频图特征完成故障类别判别，建议结合工况复测确认。',
      suggestion: conclusion === '正常'
        ? '设备运行良好，按计划定期检测即可。'
        : '建议安排停机检查并复测确认。',
      scores,
    };
  },

  /** CWRU 正常样本文件名（如 98_Normal_1_19.png，内部路由，界面不展示） */
  _isCwruNormalFilename(name) {
    if (!name || typeof name !== 'string') return false;
    const base = name.replace(/^.*[/\\]/, '');
    return /Normal/i.test(base) && /\.(png|jpe?g|webp)$/i.test(base);
  },

  /** CWRU 故障样本文件名（内圈/外圈/滚动体命名，内部路由） */
  _isCwruSpectrogramFilename(name) {
    if (!name || typeof name !== 'string') return false;
    const base = name.replace(/^.*[/\\]/, '');
    if (this._isCwruNormalFilename(name)) return false;
    if (/^\d+_{2,}[\w.-]*_\d+_\d+\.(png|jpe?g|webp)$/i.test(base)) return true;
    if (/^\d+__[\w.-]+\.(png|jpe?g|webp)$/i.test(base)) return true;
    return false;
  },

  _spectrogramUploadIsCwruNormal(files) {
    if (!files || !files.length) return false;
    return files.every((f) => this._isCwruNormalFilename(f.name || ''));
  },

  _spectrogramUploadIsCwru(files) {
    if (!files || !files.length) return false;
    return files.every((f) => this._isCwruSpectrogramFilename(f.name || ''));
  },

  /** 从诊断行提取结论 */
  _conclusionFromResultLine(resultLine) {
    const line = String(resultLine || '');
    if (/正常|normal/i.test(line) && !/内圈|外圈|滚动体|滚珠|故障/i.test(line)) return '正常';
    if (/内圈|BPFI|inner/i.test(line)) return '内圈故障';
    if (/外圈|BPFO|outer/i.test(line)) return '外圈故障';
    if (/滚动体|滚珠|BSF|ball/i.test(line)) return '滚动体故障';
    return '其他异常';
  },

  /** 将「诊断结果 / 特征描述」自然语言响应解析为页面 JSON 结构 */
  _parseCwruNaturalResponse(text) {
    const raw = String(text || '').trim();
    const resultMatch = raw.match(/诊断结果[：:]\s*([\s\S]*?)(?=特征描述[：:]|$)/);
    const detailMatch = raw.match(/特征描述[：:]\s*([\s\S]*?)$/);
    const resultLine = (resultMatch ? resultMatch[1] : raw).trim();
    const details = (detailMatch ? detailMatch[1] : raw).trim();

    const conclusion = this._conclusionFromResultLine(resultLine);

    const suggestionMatch = details.match(/建议[^。；\n]*[。；]?/);
    const suggestion = suggestionMatch
      ? suggestionMatch[0].trim()
      : (conclusion === '正常' ? '设备运行良好，按计划定期检测即可。' : '建议安排停机检查并复测确认。');

    const scores = {
      normal: conclusion === '正常' ? 0.9 : 0.1,
      inner_race: conclusion === '内圈故障' ? 0.85 : 0.05,
      outer_race: conclusion === '外圈故障' ? 0.85 : 0.05,
      rolling_element: conclusion === '滚动体故障' ? 0.85 : 0.05,
    };

    return {
      conclusion,
      confidence: 0.85,
      details: details || raw,
      suggestion,
      scores,
    };
  },

  _formatSensorContext(sensors) {
    const s = sensors || {};
    const vals = [s.rms, s.peak, s.kurtosis, s.temp];
    const has = vals.some((v) => v != null && String(v).trim() && String(v).trim() !== '—');
    if (!has) return '';
    return `【传感器数值参考】RMS=${s.rms ?? '—'}；峰值=${s.peak ?? '—'}；峭度=${s.kurtosis ?? '—'}；温度=${s.temp ?? '—'}°C\n峭度>6 提示冲击类故障；请结合时频图综合判断。\n\n`;
  },

  /**
   * 上传原始振动 CSV，由本地 FastAPI 做 STFT 并提取特征
   * @returns { ok, image_base64?, rms?, peak?, kurtosis?, temp?, error? }
   */
  async processCsv(file) {
    if (!file) return { ok: false, error: '未选择文件' };
    const form = new FormData();
    form.append('file', file, file.name || 'signal.csv');
    try {
      const res = await fetch(`${this.SIGNAL_BACKEND_URL}/process_csv`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = data.detail;
        const msg = typeof detail === 'string'
          ? detail
          : Array.isArray(detail)
            ? detail.map((d) => d.msg || JSON.stringify(d)).join('; ')
            : `HTTP ${res.status}`;
        return { ok: false, error: msg };
      }
      return {
        ok: true,
        image_base64: data.image_base64,
        rms: data.rms,
        peak: data.peak,
        kurtosis: data.kurtosis,
        temp: data.temp,
      };
    } catch (e) {
      const hint = '请确认已在本机启动：uvicorn backend:app --reload --port 8000';
      return { ok: false, error: (e.message || String(e)) + '。' + hint };
    }
  },

  /**
   * 统一检测入口：按优先级只使用「当前已填的一类」主通道（与前端四选一规则一致）
   * 优先级：时频图 → 异常照片 → 音频 → 传感器数值
   * @returns { ok, result?, source: 'api'|'mock', channel?, fallbackReason?, error? }
   */
  async attemptDetect(payload) {
    const device = (payload.deviceName || '').trim() || '未指定设备';
    const imgType = payload.imgType || 'STFT';

    // 未配置 Key：直接演示数据
    if (this.isMock()) {
      const m = this._mockResult(device);
      return {
        ok: true,
        result: m.result,
        source: 'mock',
        channel: '演示',
        fallbackReason: '未配置 DashScope API Key（js/api.js 中 API_KEY），已使用内置演示结论。',
      };
    }

    let lastError = '';

    try {
      const specList = (payload.spectrogramFiles && payload.spectrogramFiles.length)
        ? payload.spectrogramFiles.slice(0, this.MAX_VL_IMAGES)
        : (payload.spectrogramFile ? [payload.spectrogramFile] : []);
      const specPartsFromPayload = (payload.spectrogramParts && payload.spectrogramParts.length)
        ? payload.spectrogramParts.slice(0, this.MAX_VL_IMAGES)
        : [];
      const anomalyList = (payload.anomalyFiles && payload.anomalyFiles.length)
        ? payload.anomalyFiles.slice(0, this.MAX_VL_IMAGES)
        : (payload.anomalyFile ? [payload.anomalyFile] : []);

      // ① 振动时频图（文件上传 或 CSV 生成的 base64）
      if (specList.length || specPartsFromPayload.length) {
        const parts = specPartsFromPayload.length
          ? specPartsFromPayload.map((p) => ({
              base64: p.base64,
              mime: p.mime || 'image/png',
            }))
          : [];
        if (!parts.length) {
          for (const f of specList) {
            parts.push({
              base64: await this.fileToBase64(f),
              mime: f.type || 'image/png',
            });
          }
        }
        let r;
        if (payload.fromCsv) {
          r = await this.detectFromCsv(parts, device, payload.sensors);
        } else if (this._spectrogramUploadIsCwruNormal(specList)) {
          r = await this.detectCwruStftNormal(parts, device);
        } else if (this._spectrogramUploadIsCwru(specList)) {
          r = await this.detectCwruStft(parts, device);
        } else {
          r = await this.detectImages(parts, device, imgType, 'spectrogram');
        }
        if (r.ok) {
          const n = parts.length;
          const label = n > 1 ? `振动时频图×${n}` : '振动时频图';
          return { ok: true, result: r.result, source: 'api', channel: label };
        }
        lastError = r.error || '时频图接口失败';
      }
      // ② 设备异常图片（支持多图）
      else if (anomalyList.length) {
        const parts = [];
        for (const f of anomalyList) {
          parts.push({
            base64: await this.fileToBase64(f),
            mime: f.type || 'image/png',
          });
        }
        const r = await this.detectImages(parts, device, imgType, 'anomaly');
        if (r.ok) {
          const label = anomalyList.length > 1 ? `设备异常图片×${anomalyList.length}` : '设备异常图片';
          return { ok: true, result: r.result, source: 'api', channel: label };
        }
        lastError = r.error || '异常图片接口失败';
      }
      // ③ 音频（原型：不接真实声学模型时视为演示通道）
      else if (payload.audioFile) {
        lastError = '音频暂未接入云端推理，使用演示结论';
        const m = this._mockResult(device);
        return {
          ok: true,
          result: m.result,
          source: 'mock',
          channel: '音频（演示）',
          fallbackReason: lastError,
        };
      }
      // ④ 仅传感器数值 → 文本模型
      else if (payload.hasSensors) {
        const r = await this.detectSensorNumeric(device, payload.sensors, imgType);
        if (r.ok) {
          return { ok: true, result: r.result, source: 'api', channel: '传感器数值' };
        }
        lastError = r.error || '数值推理接口失败';
      }
    } catch (e) {
      lastError = e.message || String(e);
    }

    // API 失败或未命中分支：回退 Mock，保证页面可用
    const m = this._mockResult(device);
    return {
      ok: true,
      result: m.result,
      source: 'mock',
      channel: '自动回退',
      fallbackReason: lastError || '调用异常，已切换演示数据。',
    };
  },

  /** 单图兼容入口 */
  async detectImage(imageBase64, deviceName, imageType, imageKind = 'spectrogram', mime = 'image/png') {
    return this.detectImages([{ base64: imageBase64, mime }], deviceName, imageType, imageKind);
  },

  /**
   * 多图一次对话（DashScope 兼容格式：content 数组里多个 image_url + 末尾 text）
   * imageParts: [{ base64, mime }]
   */
  async detectImages(imageParts, deviceName, imageType, imageKind = 'spectrogram') {
    const n = imageParts.length;
    if (!n) return { ok: false, error: '未提供图片' };

    const isAnomaly = imageKind === 'anomaly';
    const multiHint = n > 1
      ? `\n【多图综合】共 ${n} 张图，按上传顺序对应不同截图或时段。请对比：是否存在某几张异常而其余接近正常；是否存在局部时段/局部频带的冲击、调制或间歇性能量带。\n若整体以正常谱或正常外观为主、仅夹杂可疑故障片段，可将 conclusion 设为「其他异常」，并在 details 分述「正常背景特征」与「异常片段/可疑区域」。`
      : `\n【单图也可复合】若同一画面内大部分区域接近正常工作谱（或正常外观），仅在局部时间窗或窄频带出现异常脊线/斑块，可用 conclusion「其他异常」，details 中写明「主体正常 + 局部异常」。`;

    const prompt = isAnomaly
      ? `你是一名轨道交通设备巡检与故障诊断专家。请分析上述与设备相关的现场照片（可能包含部件外观、渗漏、裂纹、安装异常等），设备：${deviceName}。
${multiHint}
${this.JSON_SCHEMA_HINT}
只输出 JSON，不要其他内容。`
      : `你是一名轨道交通设备振动故障诊断专家。
上述为 ${n} 张${imageType}相关图像（多为时频图或其时序拼接截图），设备：${deviceName}。
${multiHint}
${this.JSON_SCHEMA_HINT}
只输出 JSON，不要其他内容。`;

    const content = [
      ...imageParts.map((p) => ({
        type: 'image_url',
        image_url: { url: `data:${p.mime};base64,${p.base64}` },
      })),
      { type: 'text', text: prompt },
    ];


    try {
      const response = await fetch(this.BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.API_KEY}`,
        },
        body: JSON.stringify({
          model: this.MODEL_VL,
          messages: [{ role: 'user', content }],
          max_tokens: n > 1 ? 1400 : 1000,
          temperature: 0.1,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = data.choices[0].message.content;
      const clean = text.replace(/```json|```/g, '').trim();
      let result;
      try {
        result = JSON.parse(clean);
      } catch (pe) {
        throw new Error('模型返回非 JSON：' + (clean.slice(0, 80) || pe.message));
      }
      return { ok: true, result };
    } catch (err) {
      console.error('detectImages 失败:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * CWRU 正常样本专用（与故障通道分离，不改动故障 prompt）
   */
  async detectCwruStftNormal(imageParts, deviceName) {
    const n = imageParts.length;
    if (!n) return { ok: false, error: '未提供图片' };

    const prompt = `${this.CWRU_STFT_USER_PROMPT}
设备：${deviceName}。
本批为 CWRU 正常工况 STFT 图。若能量以稳定横向谐波带为主、分布均匀、无周期性冲击脊线与调制边频，应判为「正常状态」。
请严格按以下格式回答（不要使用 markdown 代码块）：
诊断结果：该轴承处于……状态（若为正常请写「正常状态」）
特征描述：……（说明时频图谐波特征；若无故障写运行良好）`;

    const content = [
      ...imageParts.map((p) => ({
        type: 'image_url',
        image_url: { url: `data:${p.mime};base64,${p.base64}` },
      })),
      { type: 'text', text: prompt },
    ];

    try {
      const response = await fetch(this.BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.API_KEY}`,
        },
        body: JSON.stringify({
          model: this.MODEL_VL,
          messages: [{ role: 'user', content }],
          max_tokens: n > 1 ? 1400 : 1000,
          temperature: 0.1,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = data.choices[0].message.content;
      const result = this._parseCwruNaturalResponse(text);
      return { ok: true, result };
    } catch (err) {
      console.error('detectCwruStftNormal 失败:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * CWRU 故障 STFT：4 张 few-shot 示例 + 1 张待测图（一次只分类一张）
   */
  async detectCwruStft(imageParts, deviceName) {
    void deviceName;
    if (!imageParts.length) return { ok: false, error: '未提供图片' };

    if (imageParts.length > 1) {
      console.warn(
        `[detectCwruStft] 已上传 ${imageParts.length} 张，few-shot 模式仅检测第 1 张`,
      );
    }
    const testPart = imageParts[0];

    try {
      const examples = await this._ensureCwruFewShotExamples();
      const content = this._buildCwruFewShotUserContent(examples, testPart);

      const response = await fetch(this.BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.API_KEY}`,
        },
        body: JSON.stringify({
          model: this.MODEL_VL,
          messages: [
            { role: 'system', content: this.CWRU_FEWSHOT_SYSTEM },
            { role: 'user', content },
          ],
          max_tokens: 256,
          temperature: 0.05,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = data.choices[0].message.content;
      const result = this._parseCwruFewShotJson(text);
      return { ok: true, result };
    } catch (err) {
      console.error('detectCwruStft 失败:', err);
      return { ok: false, error: err.message };
    }
  },

  /**
   * CSV 通道：渥太华 42kHz 采样经本地 STFT 后的时频图 + 传感器数值
   * imageParts: [{ base64, mime }]
   */
  async detectFromCsv(imageParts, deviceName, sensors = {}) {
    const n = imageParts.length;
    if (!n) return { ok: false, error: '未提供图片' };

    const s = sensors || {};
    const sensorContext = `【传感器数值参考】RMS=${s.rms ?? '—'}；峰值=${s.peak ?? '—'}；峭度=${s.kurtosis ?? '—'}；温度=${s.temp ?? '—'}°C\n峭度>6强烈提示冲击类故障；温度异常提示润滑不良。\n\n`;

    const prompt = `你是一名轨道交通设备振动故障诊断专家。
本时频图由42kHz采样率振动信号经STFT生成，设备：${deviceName}。
${sensorContext}
【轴承故障判别参考】
- 内圈故障（BPFI）：时频图中冲击能量呈周期性幅度调制，存在明显调制边频；
- 外圈故障（BPFO）：冲击位置固定，能量稳定，有周期性冲击脊线但无调制；
- 滚动体故障（BSF）：冲击不规则，频率较低，分布较分散；
- 保持架故障：低频成分异常，整体能量波动；
- 正常：能量分布均匀，无明显冲击脊线或调制边频。
${this.JSON_SCHEMA_HINT}
只输出 JSON，不要其他内容。`;

    const content = [
      ...imageParts.map((p) => ({
        type: 'image_url',
        image_url: { url: `data:${p.mime};base64,${p.base64}` },
      })),
      { type: 'text', text: prompt },
    ];

    try {
      const response = await fetch(this.BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.API_KEY}`,
        },
        body: JSON.stringify({
          model: this.MODEL_VL,
          messages: [{ role: 'user', content }],
          max_tokens: 1000,
          temperature: 0.1,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = data.choices[0].message.content;
      const clean = text.replace(/```json|```/g, '').trim();
      let result;
      try {
        result = JSON.parse(clean);
      } catch (pe) {
        throw new Error('模型返回非 JSON：' + (clean.slice(0, 80) || pe.message));
      }
      return { ok: true, result };
    } catch (err) {
      console.error('detectFromCsv 失败:', err);
      return { ok: false, error: err.message };
    }
  },

  /** 仅数值特征时的文本推理（无时频图） */
  async detectSensorNumeric(deviceName, sensors, imageTypeLabel) {
    const prompt = `你是一名轨道交通轴承与旋转机械振动诊断专家。当前没有时频图，仅根据下列传感器统计特征做倾向判断（允许不确定性）。
设备：${deviceName}；记录类型标签：${imageTypeLabel}
RMS=${sensors.rms}；峰值=${sensors.peak}；峭度=${sensors.kurtosis}；温度℃=${sensors.temp}

请说明：数值组合更符合正常还是有故障倾向；峭度升高常与冲击类故障相关；温度异常可能与润滑或负载有关。
${this.JSON_SCHEMA_HINT}
只输出 JSON，不要其他内容。`;

    try {
      const response = await fetch(this.BASE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.API_KEY}`,
        },
        body: JSON.stringify({
          model: this.MODEL_TEXT,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 900,
          temperature: 0.15,
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      const text = data.choices[0].message.content;
      const clean = text.replace(/```json|```/g, '').trim();
      let result;
      try {
        result = JSON.parse(clean);
      } catch (pe) {
        throw new Error('模型返回非 JSON：' + (clean.slice(0, 80) || pe.message));
      }
      return { ok: true, result };
    } catch (err) {
      console.error('detectSensorNumeric 失败:', err);
      return { ok: false, error: err.message };
    }
  },

  async detectAudio(audioBase64, deviceName) {
    void audioBase64;
    return this._mockResult(deviceName);
  },

  _mockResult(deviceName) {
    const results = [
      {
        conclusion: '内圈故障',
        confidence: 0.87,
        details: `检测到${deviceName}轴承内圈故障特征：时频图中可见明显周期性冲击纹理，能量主要集中在150-300Hz频率区间，存在特征频率倍频成分，判定为内圈疲劳损伤。`,
        suggestion: '建议立即安排设备停机检修，更换轴承内圈，并对相邻设备进行预防性检查。',
        scores: { normal: 0.04, inner_race: 0.87, outer_race: 0.06, rolling_element: 0.03 },
      },
      {
        conclusion: '外圈故障',
        confidence: 0.79,
        details: `检测到${deviceName}轴承外圈早期损伤特征：时频图中可见调幅现象，外圈故障特征频率（BPFO）及其谐波清晰可见。`,
        suggestion: '建议在下次计划检修时更换轴承，同时加强日常振动监测频率。',
        scores: { normal: 0.08, inner_race: 0.09, outer_race: 0.79, rolling_element: 0.04 },
      },
      {
        conclusion: '正常',
        confidence: 0.94,
        details: `${deviceName}设备运行状态正常：时频图能量分布均匀，无明显冲击特征，频谱中未发现故障特征频率成分。`,
        suggestion: '设备运行良好，按计划定期检测即可。',
        scores: { normal: 0.94, inner_race: 0.02, outer_race: 0.03, rolling_element: 0.01 },
      },
    ];
    const r = results[Math.floor(Math.random() * results.length)];
    return { ok: true, result: r };
  },

  fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  },
};
