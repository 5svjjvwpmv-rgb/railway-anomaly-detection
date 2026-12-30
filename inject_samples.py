import base64
import json

files = {
    'SAMPLE_NORMAL': '/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/normal/98_Normal_1_19.png',
    'SAMPLE_INNER': '/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/inner_race/021__209_0_18.png',
    'SAMPLE_OUTER': '/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/outer_race/021___3__248_2_7.png',
    'SAMPLE_BALL': '/Users/dduoduo/PycharmProjects/Bearing_Anomaly_Detection/scripts/CWRU/CWRU_Processed_Images/stft/ball/028__3006_1_14.png',
}

result = {}
for key, path in files.items():
    with open(path, 'rb') as f:
        result[key] = base64.b64encode(f.read()).decode('ascii')

with open('samples.json', 'w') as f:
    json.dump(result, f)
print('done')
