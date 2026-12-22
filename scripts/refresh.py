#!/usr/bin/env python3
"""Refresh Seoul Encore JSON from the official Olympic Park schedule.

Official session times come from Olympic Park pages. KOPIS is optional
cross-check only. Kakao REST walking times are used when KAKAO_REST_KEY is set.
On failure the last good events.json is kept.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from html import unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
POSTERS = ROOT / "assets" / "posters"
POSTER_BASE = "https://www.ksponco.or.kr/olympicpark/attachFiles/eventInfo/"
KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 SeoulEncoreRefresh/1.0"
LIST_AJAX = "https://www.ksponco.or.kr/olympicpark/eventInfo/eventInfoListAjax.es"
DETAIL = "https://www.ksponco.or.kr/olympicpark/eventInfo/eventInfoView.es?evtSeq={seq}&mid=a20301010200"
OFFICIAL_LIST = "https://www.ksponco.or.kr/olympicpark/eventInfo/eventInfoList.es?mid=a20301010100"

VENUE_ALIASES = [
    ("kspo-dome", ["KSPO DOME", "체조경기장"]),
    ("ticketlink-live-arena", ["티켓링크", "핸드볼"]),
    ("olympic-hall", ["올림픽홀"]),
    ("muse-live", ["뮤즈라이브"]),
    ("woori-art-hall", ["우리금융아트홀", "역도"]),
    ("k-art-hall", ["K-아트홀", "K아트홀"]),
]

VENUES = [
    {
        "id": "kspo-dome",
        "nameKo": "KSPO DOME",
        "nameEn": "KSPO DOME",
        "lat": 37.51915,
        "lng": 127.12736,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301030800",
        "nearestGateKo": "동2문",
        "nearestGateEn": "East Gate 2",
    },
    {
        "id": "ticketlink-live-arena",
        "nameKo": "티켓링크 라이브 아레나",
        "nameEn": "Ticketlink Live Arena",
        "lat": 37.517345,
        "lng": 127.126313,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301030900",
        "nearestGateKo": "동2문",
        "nearestGateEn": "East Gate 2",
    },
    {
        "id": "olympic-hall",
        "nameKo": "올림픽홀",
        "nameEn": "Olympic Hall",
        "lat": 37.51471,
        "lng": 127.12752,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301031000",
        "nearestGateKo": "동2문",
        "nearestGateEn": "East Gate 2",
    },
    {
        "id": "muse-live",
        "nameKo": "뮤즈라이브",
        "nameEn": "Muse Live",
        "lat": 37.51455,
        "lng": 127.12705,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301031300",
        "nearestGateKo": "동2문",
        "nearestGateEn": "East Gate 2",
    },
    {
        "id": "woori-art-hall",
        "nameKo": "우리금융아트홀",
        "nameEn": "Woori Art Hall",
        "lat": 37.51669,
        "lng": 127.12503,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301031100",
        "nearestGateKo": "남2문",
        "nearestGateEn": "South Gate 2",
    },
    {
        "id": "k-art-hall",
        "nameKo": "K-아트홀",
        "nameEn": "K-Art Hall",
        "lat": 37.51336,
        "lng": 127.12682,
        "officialUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20301031200",
        "nearestGateKo": "남2문",
        "nearestGateEn": "South Gate 2",
    },
]

STATIONS = [
    {
        "id": "olympic-park",
        "nameKo": "올림픽공원역",
        "nameEn": "Olympic Park Station",
        "linesKo": "5·9호선",
        "linesEn": "Lines 5 and 9",
        "exitKo": "3·4번 출구",
        "exitEn": "Exits 3 and 4",
        "lat": 37.51614,
        "lng": 127.13087,
        "innerPark": False,
    },
    {
        "id": "hanseong-baekje",
        "nameKo": "한성백제역",
        "nameEn": "Hanseong Baekje Station",
        "linesKo": "9호선",
        "linesEn": "Line 9",
        "exitKo": "2번 출구",
        "exitEn": "Exit 2",
        "lat": 37.51667,
        "lng": 127.11621,
        "innerPark": True,
    },
    {
        "id": "mongchon-toseong",
        "nameKo": "몽촌토성역",
        "nameEn": "Mongchontoseong Station",
        "linesKo": "8호선",
        "linesEn": "Line 8",
        "exitKo": "1번 출구",
        "exitEn": "Exit 1",
        "lat": 37.51765,
        "lng": 127.11276,
        "innerPark": True,
    },
]

# Previously checked KSPO DOME estimates stay as the baseline for that hall.
KSPO_STATION_WALKS = {
    "olympic-park": 11,
    "hanseong-baekje": 20,
    "mongchon-toseong": 23,
}
KSPO_MEETING_WALKS = {
    "cu-olympic-park": 8,
    "paris-kitchen": 8,
    "twosome-plaza": 8,
    "songdo-bulgogi": 8,
    "jeil-jemyeonso": 8,
}


def now_kst() -> datetime:
    return datetime.now(KST)


def load_env() -> dict:
    values = {}
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            values[key.strip()] = val.strip().strip('"').strip("'")
    for key in ("KAKAO_REST_KEY", "KAKAO_JS_KEY", "KOPIS_SERVICE_KEY"):
        if os.environ.get(key):
            values[key] = os.environ[key]
    return values


def fetch(url: str, data: bytes | None = None, headers: dict | None = None) -> bytes:
    hdrs = {"User-Agent": UA}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs)
    with urllib.request.urlopen(req, timeout=30) as res:
        return res.read()


def fetch_text(url: str) -> str:
    return fetch(url).decode("utf-8", "replace")


def write_json(path: Path, payload) -> None:
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def haversine_m(lat1, lng1, lat2, lng2) -> float:
    r = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def estimate_walk_min(a: dict, b: dict) -> int:
    meters = haversine_m(a["lat"], a["lng"], b["lat"], b["lng"]) * 1.35
    return max(3, int(round(meters / 75.0)))


def kakao_walk_min(rest_key: str, a: dict, b: dict) -> int | None:
    query = urllib.parse.urlencode(
        {
            "start_x": a["lng"],
            "start_y": a["lat"],
            "end_x": b["lng"],
            "end_y": b["lat"],
        }
    )
    url = "https://dapi.kakao.com/v2/routing/walk?" + query
    try:
        raw = fetch(url, headers={"Authorization": "KakaoAK " + rest_key})
        payload = json.loads(raw.decode("utf-8"))
        if payload.get("status") != "OK":
            return None
        seconds = payload["route"]["properties"]["totalTime"]
        return max(1, int(math.ceil(seconds / 60.0)))
    except Exception:
        return None


def venue_id_from_name(name: str) -> str | None:
    text = name or ""
    for vid, aliases in VENUE_ALIASES:
        if any(alias.lower() in text.lower() or alias in text for alias in aliases):
            return vid
    return None


def month_range(start: date, months: int) -> list[str]:
    out = []
    y, m = start.year, start.month
    for _ in range(months):
        out.append(f"{y:04d}{m:02d}")
        m += 1
        if m == 13:
            m = 1
            y += 1
    return out


def fetch_month(ym: str) -> list[dict]:
    body = json.dumps({"nowYM": ym, "plcCd": ""}).encode("utf-8")
    raw = fetch(
        LIST_AJAX,
        data=body,
        headers={"Content-Type": "application/json;charset=UTF-8"},
    )
    parsed = json.loads(raw.decode("utf-8"))
    return parsed[0] if parsed else []


def parse_runtime(html: str) -> tuple[int | None, str]:
    m = re.search(r"<em>소요시간</em><span>(.*?)</span>", html, re.S)
    if not m:
        return None, "올림픽공원 공식 페이지에 소요시간이 없습니다."
    text = unescape(re.sub("<[^>]+>", "", m.group(1))).strip()
    if not text or text in {"-", "–"}:
        return None, "올림픽공원 공식 페이지에 소요시간이 비어 있어 종료 시각을 예상하지 않습니다."
    hm = re.search(r"(\d+)\s*시간\s*(\d+)?\s*분?", text)
    if hm:
        minutes = int(hm.group(1)) * 60 + int(hm.group(2) or 0)
        return minutes, f"올림픽공원 공식 페이지 소요시간 {text}"
    mins = re.search(r"(\d+)\s*분", text)
    if mins:
        return int(mins.group(1)), f"올림픽공원 공식 페이지 소요시간 {text}"
    return None, f"올림픽공원 공식 페이지 소요시간 표기를 해석하지 못했습니다: {text}"


def poster_name_from_html(html: str) -> str:
    m = re.search(r"/olympicpark/attachFiles/eventInfo/([^\"'?]+)", html)
    return m.group(1) if m else ""


def compress_poster(path: Path) -> None:
    try:
        from PIL import Image
    except ImportError:
        return
    if not path.exists() or path.stat().st_size < 180_000:
        return
    try:
        with Image.open(path) as img:
            img = img.convert("RGB") if img.mode not in {"RGB", "L"} else img
            img.thumbnail((720, 960))
            suffix = path.suffix.lower()
            if suffix in {".jpg", ".jpeg"}:
                img.save(path, format="JPEG", quality=82, optimize=True)
            elif suffix == ".png":
                img.save(path, format="PNG", optimize=True)
            elif suffix == ".gif":
                img.convert("P", palette=Image.ADAPTIVE).save(path, format="GIF", optimize=True)
    except Exception:
        return


def save_poster(seq: str, file_nm: str) -> tuple[str, str]:
    name = (file_nm or "").strip()
    if not name:
        return "", ""
    source = POSTER_BASE + name
    ext = Path(name).suffix.lower() or ".jpg"
    dest = POSTERS / f"{seq}{ext}"
    try:
        POSTERS.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(fetch(source))
        compress_poster(dest)
        return f"assets/posters/{seq}{ext}", source
    except Exception:
        if dest.exists():
            compress_poster(dest)
            return f"assets/posters/{seq}{ext}", source
        return "", source


def parse_detail_fields(html: str) -> dict:
    def field(label: str) -> str:
        m = re.search(rf"<em>{label}</em><span[^>]*>(.*?)</span>", html, re.S)
        if not m:
            return ""
        return unescape(re.sub("<[^>]+>", "", m.group(1))).strip()

    title_m = re.search(r"<h3[^>]*>(.*?)</h3>", html, re.S) or re.search(
        r'class="title"[^>]*>(.*?)<', html, re.S
    )
    title = unescape(re.sub("<[^>]+>", "", title_m.group(1))).strip() if title_m else ""
    runtime, note = parse_runtime(html)
    return {
        "title": title,
        "period": field("기간"),
        "time": field("시간"),
        "runtimeMin": runtime,
        "runtimeNote": note,
    }


CLOCK_TOKEN = (
    r"(?:오전|오후)?\s*\d{1,2}\s*:\s*\d{2}(?::\d{2})?\s*(?:AM|PM)?"
    r"|(?:오전|오후)?\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?"
    r"|\d{1,2}\s*(?:AM|PM)"
    r"|(?:오전|오후)\s*\d{1,2}(?!\s*[:시\d])"
)


def parse_clock(text: str) -> str | None:
    t = text.strip()
    m = re.search(r"(오전|오후)?\s*(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?\s*(AM|PM)?", t, re.I)
    if m:
        hour = int(m.group(2))
        minute = int(m.group(3))
        meridiem = m.group(1) or ""
        ampm = (m.group(4) or "").upper()
        if meridiem == "오후" or ampm == "PM":
            if hour < 12:
                hour += 12
        if (meridiem == "오전" or ampm == "AM") and hour == 12:
            hour = 0
        # 06:00:00PM style already handled by PM. Bare 06:00 on a concert page is evening.
        if not meridiem and not ampm and 1 <= hour <= 7:
            hour += 12
        return f"{hour:02d}:{minute:02d}"
    m = re.search(r"(오전|오후)?\s*(\d{1,2})\s*시\s*(\d{1,2})?\s*분?", t)
    if m:
        hour = int(m.group(2))
        minute = int(m.group(3) or 0)
        meridiem = m.group(1) or ""
        if meridiem == "오후" and hour < 12:
            hour += 12
        if meridiem == "오전" and hour == 12:
            hour = 0
        # Bare 1-7시 on concert pages is evening. 8-11시 stays morning unless marked 오후.
        if not meridiem and 1 <= hour <= 7:
            hour += 12
        return f"{hour:02d}:{minute:02d}"
    m = re.search(r"(\d{1,2})\s*(AM|PM)", t, re.I)
    if m:
        hour = int(m.group(1))
        if m.group(2).upper() == "PM" and hour < 12:
            hour += 12
        if m.group(2).upper() == "AM" and hour == 12:
            hour = 0
        return f"{hour:02d}:00"
    m = re.search(r"(오전|오후)\s*(\d{1,2})\s*$", t)
    if m:
        hour = int(m.group(2))
        if m.group(1) == "오후" and hour < 12:
            hour += 12
        if m.group(1) == "오전" and hour == 12:
            hour = 0
        return f"{hour:02d}:00"
    return None


def find_clocks(text: str) -> list[str]:
    clocks = []
    for m in re.finditer(CLOCK_TOKEN, text, re.I):
        clock = parse_clock(m.group(0))
        if clock:
            clocks.append(clock)
    return clocks


def daterange(start: date, end: date):
    cur = start
    while cur <= end:
        yield cur
        cur += timedelta(days=1)


def parse_period(period: str, fallback_begin: str, fallback_end: str) -> tuple[date, date]:
    m = re.search(r"(20\d{2}-\d{2}-\d{2})\s*~\s*(20\d{2}-\d{2}-\d{2})", period or "")
    if m:
        return date.fromisoformat(m.group(1)), date.fromisoformat(m.group(2))
    return date.fromisoformat(fallback_begin), date.fromisoformat(fallback_end)


def add_session(bucket: dict, day: date, start: str | None):
    key = (day.isoformat(), start or "")
    bucket[key] = {"date": day.isoformat(), "start": start}


def parse_sessions(begin: date, end: date, time_text: str, holidays: set[str]) -> list[dict]:
    text = (time_text or "").strip()
    found: dict = {}
    if not text:
        if begin == end:
            add_session(found, begin, None)
        else:
            for day in daterange(begin, end):
                add_session(found, day, None)
        return [
            {
                "id": f"{day['date']}-{(day['start'] or 'tba').replace(':','')}",
                "date": day["date"],
                "start": day["start"],
                "endOfficial": None,
                "status": "scheduled",
            }
            for day in found.values()
        ]

    date_pat = re.compile(
        r"(?:(20\d{2})\s*[.\-년]\s*)?(\d{1,2})\s*[.\-월]\s*(\d{1,2})\s*일?(?:\([^)]*\))?(?:\s*[A-Z]{3})?"
    )
    date_matches = list(date_pat.finditer(text))
    used_explicit = False
    for i, m in enumerate(date_matches):
        year = int(m.group(1) or begin.year)
        month = int(m.group(2))
        day_n = int(m.group(3))
        try:
            day = date(year, month, day_n)
        except ValueError:
            continue
        if day < begin or day > end:
            try:
                day = date(end.year, month, day_n)
            except ValueError:
                continue
            if day < begin or day > end:
                continue
        tail_end = date_matches[i + 1].start() if i + 1 < len(date_matches) else len(text)
        tail = text[m.end() : tail_end]
        # A trailing weekday rule after a date range belongs to the whole run, not the last date.
        if re.search(r"[월화수목금토일]", tail) and find_clocks(tail):
            continue
        clocks = find_clocks(tail)
        if clocks:
            for clock in clocks:
                add_session(found, day, clock)
            used_explicit = True

    weekday_rules = []
    # 수목금 19시 30분 / 토 15시, 19시 / 일 14시 / 토, 일 오후 5시
    for m in re.finditer(
        r"([월화수목금토일](?:\s*,\s*[월화수목금토일]|[월화수목금토일])*)\s*((?:오전|오후|AM|PM|시|분|[:\d,\s/])+)",
        text,
        re.I,
    ):
        days = re.findall(r"[월화수목금토일]", m.group(1))
        clocks = find_clocks(m.group(2))
        if days and clocks:
            weekday_rules.append((days, clocks))

    weekend_holiday = bool(re.search(r"주말\s*및\s*공휴일", text))
    weekend_holiday_clock = parse_clock(text) if weekend_holiday else None

    ko_wd = "월화수목금토일"
    if weekday_rules or weekend_holiday:
        for day in daterange(begin, end):
            iso = day.isoformat()
            if any(k[0] == iso for k in found):
                continue
            wd = ko_wd[day.weekday()]
            if weekend_holiday and (day.weekday() >= 5 or iso in holidays):
                add_session(found, day, weekend_holiday_clock)
                continue
            for days, clocks in weekday_rules:
                if wd in days:
                    for clock in clocks:
                        add_session(found, day, clock)

    if not found:
        # Weekday + clock without explicit dates, e.g. 금 18시 30분 / 토 18시 / 일 17시
        loose = list(
            re.finditer(
                r"([월화수목금토일])\s*((?:오전|오후)?\s*\d{1,2}(?:\s*:\s*\d{2}|\s*시(?:\s*\d{1,2}\s*분)?|\s*(?:AM|PM)))",
                text,
                re.I,
            )
        )
        if loose:
            rules = {}
            for m in loose:
                clock = parse_clock(m.group(2))
                if clock:
                    rules.setdefault(m.group(1), []).append(clock)
            for day in daterange(begin, end):
                wd = ko_wd[day.weekday()]
                for clock in rules.get(wd, []):
                    add_session(found, day, clock)

    if not found and used_explicit:
        pass
    if not found:
        for day in daterange(begin, end):
            add_session(found, day, parse_clock(text))

    sessions = []
    for item in sorted(found.values(), key=lambda x: (x["date"], x["start"] or "")):
        start = item["start"]
        sid = f"{item['date']}-{(start or 'tba').replace(':','')}"
        sessions.append(
            {
                "id": sid,
                "date": item["date"],
                "start": start,
                "endOfficial": None,
                "status": "scheduled",
            }
        )
    return sessions


def slug(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9가-힣]+", "-", text).strip("-").lower()
    return s[:48] or "event"


def artist_from_title(title: str) -> str:
    text = (title or "").strip()
    musical = re.search(r"뮤지컬\s*[〈<](.+?)[〉>]", text)
    if musical:
        return musical.group(1).strip()
    text = re.sub(r"^\d{4}\s*", "", text)
    text = re.split(
        r"\s*(?:단독\s*)?(?:연말\s*)?(?:CONCERT|콘서트|LIVE|TOUR|팬콘서트|FANMEETING|내한공연)",
        text,
        maxsplit=1,
        flags=re.I,
    )[0]
    for _ in range(4):
        nxt = re.sub(r"\s*(Special|Musical|단독|연말|첫|전국투어)$", "", text, flags=re.I)
        nxt = re.sub(r"\s*\d+주년.*$", "", nxt)
        nxt = re.sub(r"\s*기념 공연.*$", "", nxt)
        nxt = re.sub(r"\s*\[[^\]]+\]\s*$", "", nxt)
        nxt = nxt.strip(" -〈〉[]［］':")
        if nxt == text:
            break
        text = nxt
    return text or title


def collect_events(holidays: list[str]) -> list[dict]:
    today = now_kst().date()
    months = month_range(today.replace(day=1), 8)
    items = {}
    for ym in months:
        for item in fetch_month(ym):
            items[str(item.get("evtSeq"))] = item
    events = []
    holiday_set = set(holidays)
    for seq, item in items.items():
        venue_id = venue_id_from_name(item.get("plc") or "")
        if not venue_id:
            continue
        html = fetch_text(DETAIL.format(seq=seq))
        detail = parse_detail_fields(html)
        title = item.get("title") or detail["title"] or f"event-{seq}"
        poster, poster_source = save_poster(seq, item.get("fileNm") or poster_name_from_html(html))
        begin, end = parse_period(detail["period"], item.get("beginDt"), item.get("endDt"))
        time_text = detail["time"] or item.get("tm") or ""
        sessions = parse_sessions(begin, end, time_text, holiday_set)
        sessions = [s for s in sessions if s["date"] >= today.isoformat()]
        if not sessions:
            continue
        event_id = f"{slug(title)}-{seq}"
        for s in sessions:
            s["id"] = f"{event_id}-{s['id']}"
        events.append(
            {
                "id": event_id,
                "title": title,
                "artist": artist_from_title(title),
                "venueId": venue_id,
                "officialUrl": DETAIL.format(seq=seq),
                "poster": poster,
                "posterSourceUrl": poster_source or DETAIL.format(seq=seq),
                "posterCreditKo": "올림픽공원 공식 일정 포스터",
                "posterCreditEn": "Poster from the official Olympic Park schedule",
                "checkedAt": today.isoformat(),
                "runtimeMin": detail["runtimeMin"],
                "runtimeNote": detail["runtimeNote"],
                "runtimeNoteEn": (
                    f"Official running time {detail['runtimeMin']} min"
                    if detail["runtimeMin"]
                    else "The official page does not list a running time, so the end time is not estimated."
                ),
                "relatedNote": "",
                "relatedNoteEn": "",
                "sessions": sessions,
            }
        )
    events.sort(key=lambda e: (e["sessions"][0]["date"], e["venueId"], e["title"]))
    return events


def kopis_crosscheck(service_key: str, events: list[dict]) -> dict:
    if not service_key:
        return {"used": False, "matched": 0, "note": "KOPIS key not set"}
    today = now_kst().date()
    end = today + timedelta(days=30)
    titles = {e["title"] for e in events}
    matched = 0
    try:
        url = (
            "http://www.kopis.or.kr/openApi/restful/pblprfr?"
            + urllib.parse.urlencode(
                {
                    "service": service_key,
                    "stdate": today.strftime("%Y%m%d"),
                    "eddate": end.strftime("%Y%m%d"),
                    "cpage": 1,
                    "rows": 100,
                    "shprfnmfct": "올림픽공원",
                }
            )
        )
        xml = fetch_text(url)
        kopis_titles = re.findall(r"<prfnm>(.*?)</prfnm>", xml)
        for title in kopis_titles:
            if any(title in t or t in title for t in titles):
                matched += 1
        return {"used": True, "matched": matched, "kopisCount": len(kopis_titles)}
    except Exception as exc:
        return {"used": True, "matched": 0, "error": str(exc)}


def load_points():
    stops = read_json(DATA / "stops.json", {"stops": []})
    places = read_json(DATA / "places.json", {"places": []})
    return stops, places


def build_walks(rest_key: str | None) -> dict:
    stops_data, places_data = load_points()
    venues = {v["id"]: v for v in VENUES}
    stations = {s["id"]: s for s in STATIONS}
    stops = {s["id"]: s for s in stops_data.get("stops", [])}
    places = {p["id"]: p for p in places_data.get("places", [])}
    source = "kakao-walk" if rest_key else "estimate"

    def minutes(a, b, fallback=None):
        if rest_key:
            walked = kakao_walk_min(rest_key, a, b)
            if walked is not None:
                return walked, "kakao-walk"
        if fallback is not None:
            return fallback, "estimate"
        return estimate_walk_min(a, b), "estimate"

    venue_to_station = {}
    venue_to_stop = {}
    venue_to_place = {}
    used_kakao = False
    for vid, venue in venues.items():
        venue_to_station[vid] = {}
        venue_to_stop[vid] = {}
        venue_to_place[vid] = {}
        for sid, station in stations.items():
            fallback = KSPO_STATION_WALKS.get(sid) if vid == "kspo-dome" else None
            mins, src = minutes(venue, station, fallback)
            venue_to_station[vid][sid] = mins
            used_kakao = used_kakao or src == "kakao-walk"
        for stop_id, stop in stops.items():
            fallback = KSPO_MEETING_WALKS.get(stop_id) if vid == "kspo-dome" else None
            mins, src = minutes(venue, stop, fallback)
            venue_to_stop[vid][stop_id] = mins
            used_kakao = used_kakao or src == "kakao-walk"
        for place_id, place in places.items():
            mins, src = minutes(venue, place)
            venue_to_place[vid][place_id] = mins
            used_kakao = used_kakao or src == "kakao-walk"

    stop_to_station = {}
    for stop_id, stop in stops.items():
        stop_to_station[stop_id] = {}
        for sid, station in stations.items():
            fallback = (stop.get("walkToStationMin") or {}).get(sid)
            mins, src = minutes(stop, station, fallback)
            stop_to_station[stop_id][sid] = mins
            used_kakao = used_kakao or src == "kakao-walk"

    place_to_station = {}
    for place_id, place in places.items():
        place_to_station[place_id] = {}
        for sid, station in stations.items():
            mins, src = minutes(place, station)
            place_to_station[place_id][sid] = mins
            used_kakao = used_kakao or src == "kakao-walk"

    return {
        "updatedAt": now_kst().isoformat(timespec="seconds"),
        "source": "kakao-walk" if used_kakao else "estimate",
        "noteKo": "도보 시간은 카카오 도보 경로입니다." if used_kakao else "도보 시간은 좌표 기반 추정입니다.",
        "noteEn": "Walking times come from Kakao walking routes." if used_kakao else "Walking times are coordinate-based estimates.",
        "venueToStation": venue_to_station,
        "venueToStop": venue_to_stop,
        "venueToPlace": venue_to_place,
        "stopToStation": stop_to_station,
        "placeToStation": place_to_station,
    }


def write_status(ok: bool, **extra) -> None:
    payload = {
        "ok": ok,
        "updatedAt": now_kst().isoformat(timespec="seconds"),
        "sourceUrl": OFFICIAL_LIST,
        **extra,
    }
    write_json(DATA / "status.json", payload)


def main() -> int:
    DATA.mkdir(exist_ok=True)
    env = load_env()
    previous = read_json(DATA / "events.json", {})
    holidays = [
        "2026-12-25",
        "2027-01-01",
        "2027-02-06",
        "2027-02-07",
        "2027-02-08",
        "2027-02-09",
        "2027-03-01",
        "2027-05-01",
        "2027-05-03",
        "2027-05-05",
        "2027-05-13",
        "2027-06-06",
        "2027-07-17",
        "2027-07-19",
    ]
    try:
        events = collect_events(holidays)
        if not events and previous.get("events"):
            raise RuntimeError("official schedule returned no upcoming indoor events")
        checked = now_kst()
        payload = {
            "updatedAt": checked.isoformat(timespec="seconds"),
            "checkedAt": checked.date().isoformat(),
            "refreshMode": "official-monthly-ajax",
            "park": {
                "nameKo": "올림픽공원",
                "nameEn": "Olympic Park",
                "address": "서울특별시 송파구 올림픽로 424",
                "officialUrl": OFFICIAL_LIST,
                "facilitiesUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20106020000",
                "parkHoursUrl": "https://www.ksponco.or.kr/olympicpark/menu.es?mid=a20101000000",
                "innerParkClose": "22:00",
                "plazaClose": "24:00",
            },
            "defaults": {"bufferMin": 45, "exitBufferMin": 10},
            "holidays": holidays,
            "venues": VENUES,
            "stations": STATIONS,
            "events": events,
        }
        write_json(DATA / "events.json", payload)
        previous_walks = read_json(DATA / "walks.json", {})
        rest_key = env.get("KAKAO_REST_KEY") or None
        if not rest_key and previous_walks.get("source") == "kakao-walk":
            walks = previous_walks
        else:
            walks = build_walks(rest_key)
            write_json(DATA / "walks.json", walks)
        stops_data = read_json(DATA / "stops.json", {"stops": []})
        for stop in stops_data.get("stops", []):
            stop["walkFromVenueMin"] = {
                vid: (walks.get("venueToStop") or {}).get(vid, {}).get(stop["id"])
                for vid in (v["id"] for v in VENUES)
            }
        write_json(DATA / "stops.json", stops_data)
        config = read_json(DATA / "config.json", {"kakaoJsKey": "", "pollMs": 300000})
        if env.get("KAKAO_JS_KEY"):
            config["kakaoJsKey"] = env["KAKAO_JS_KEY"]
        config.setdefault("pollMs", 300000)
        write_json(DATA / "config.json", config)
        kopis = kopis_crosscheck(env.get("KOPIS_SERVICE_KEY") or "", events)
        write_status(
            True,
            eventCount=len(events),
            walkSource=walks["source"],
            kopis=kopis,
            error=None,
        )
        print(f"updated {len(events)} events, walks={walks['source']}")
        return 0
    except Exception as exc:
        write_status(False, eventCount=len(previous.get("events") or []), error=str(exc))
        print("refresh failed:", exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
