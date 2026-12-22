# Seoul Encore

올림픽공원 실내 공연이 끝난 뒤, 정한 시각까지 역에 닿을 수 있는 들를 곳을 비교하는 정적 데모입니다.

배포 주소: https://rlatkdwns575.github.io/seoul-encore/

- 한국어 / English
- 공연장 → 공연 → 회차 선택
- 공식 일정 JSON과 카카오 도보 시간

로컬에서 보려면:

```bash
python -m http.server 8765
```

그다음 `http://127.0.0.1:8765/` 를 엽니다.

일정과 도보 시간을 다시 받으려면 `.env.example`을 `.env`로 복사한 뒤 `python scripts/refresh.py`를 실행합니다. REST 키는 HTML에 넣지 않습니다.

GitHub Actions는 하루 한 번 공식 일정을 갱신합니다. 저장소 Settings → Secrets and variables → Actions에 아래 비밀값을 넣습니다.

- `KAKAO_REST_KEY`: 새 장소·새 공연의 카카오 도보 시간을 다시 계산합니다. 이 값이 없으면 일정만 갱신하고, 이전 `data/walks.json` 도보 시간은 그대로 둡니다.
- `KAKAO_JS_KEY`: 지도용 JavaScript 키입니다. `data/config.json`에만 넣고, REST 키와 섞지 않습니다.
- `KOPIS_SERVICE_KEY`: 선택 교차확인용입니다. 없어도 공식 일정 갱신은 됩니다.

비밀값을 넣은 뒤에는 Actions에서 Refresh Olympic Park schedule을 한 번 수동 실행합니다. REST 키는 HTML이나 저장소에 커밋하지 않습니다. 갱신이 실패하면 마지막 정상 JSON을 그대로 둡니다.
