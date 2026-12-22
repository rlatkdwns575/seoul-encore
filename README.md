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

GitHub Actions는 하루 한 번 공식 일정을 갱신합니다. 저장소 비밀값 `KAKAO_REST_KEY`, `KAKAO_JS_KEY`, `KOPIS_SERVICE_KEY`가 없으면 일정만 갱신하고, 이전 카카오 도보 시간은 유지합니다. 갱신이 실패하면 마지막 정상 JSON을 그대로 둡니다.
