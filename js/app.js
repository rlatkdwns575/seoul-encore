'use strict';

const LANG_KEY = 'seoul-encore-lang';
const state = {
  lang: localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ko',
  eventsData: null,
  stopsData: null,
  placesData: null,
  walksData: null,
  statusData: null,
  config: {kakaoJsKey: '', pollMs: 300000},
  loadOk: false,
  venueId: '',
  eventId: '',
  eventsOpen: true,
  sessionDate: '',
  sessionId: '',
  stationId: 'olympic-park',
  mode: 'walk',
  pick: '',
  leaveMin: null,
  deadlineMin: null,
  usingNow: false,
  map: null,
  markers: []
};

const $ = (sel) => document.querySelector(sel);
const t = (key, vars) => {
  let text = (window.I18N[state.lang] && window.I18N[state.lang][key]) || window.I18N.ko[key] || key;
  if(vars){
    Object.keys(vars).forEach(name => {
      text = text.replaceAll('{'+name+'}', vars[name]);
    });
  }
  return text;
};
const loc = (obj, koKey, enKey) => state.lang === 'en' ? (obj[enKey] || obj[koKey] || '') : (obj[koKey] || '');

function parseHm(hm){
  if(!hm) return null;
  if(hm === '24:00') return 24*60;
  const [h,m] = hm.split(':').map(Number);
  return h*60+m;
}
function formatMin(n){
  const day = Math.floor(n/1440);
  const mm = ((n%1440)+1440)%1440;
  const clock = String(Math.floor(mm/60)).padStart(2,'0')+':'+String(mm%60).padStart(2,'0');
  return day>0 ? t('nextDay')+clock : clock;
}
function todayKst(){
  return new Date().toLocaleDateString('en-CA', {timeZone:'Asia/Seoul'});
}
function weekdayIndex(dateStr){
  return new Date(dateStr+'T00:00:00Z').getUTCDay();
}
function prettyDate(dateStr){
  const [y,m,d] = dateStr.split('-').map(Number);
  if(state.lang === 'en'){
    return new Date(dateStr+'T00:00:00Z').toLocaleDateString('en-US', {timeZone:'UTC', month:'short', day:'numeric', weekday:'short'});
  }
  const wd = ['일','월','화','수','목','금','토'][weekdayIndex(dateStr)];
  return m+'월 '+d+'일 ('+wd+')';
}
function countLabel(n, oneKey, manyKey){
  if(state.lang === 'ko'){
    if(oneKey === 'showCount' || manyKey === 'showsCount') return '공연 '+n+'개';
    if(oneKey === 'sessionCount' || manyKey === 'sessionsCount') return n+'회';
  }
  const key = n === 1 ? oneKey : manyKey;
  return n+' '+t(key);
}
function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function walkSourceLabel(){
  return (state.walksData && state.walksData.source === 'kakao-walk') ? t('kakaoWalk') : t('estimate');
}
function walkNote(){
  if(!state.walksData) return '';
  return state.lang === 'en' ? state.walksData.noteEn : state.walksData.noteKo;
}
function upcomingSessions(event){
  const today = todayKst();
  return (event.sessions||[]).filter(session => session.date >= today);
}
function currentVenue(){ return (state.eventsData.venues||[]).find(v => v.id === state.venueId); }
function venueEvents(){
  return (state.eventsData.events||[]).filter(e => e.venueId === state.venueId && upcomingSessions(e).length);
}
function currentEvent(){ return venueEvents().find(e => e.id === state.eventId); }
function currentSessions(){
  const event = currentEvent();
  return event ? upcomingSessions(event) : [];
}
function currentSession(){ return currentSessions().find(s => s.id === state.sessionId); }
function currentStation(){ return state.eventsData.stations.find(s => s.id === state.stationId); }
function isHoliday(dateStr){ return (state.eventsData.holidays||[]).includes(dateStr); }
function venueWalkToStation(stationId){
  return state.walksData?.venueToStation?.[state.venueId]?.[stationId];
}
function venueWalkToStop(stopId){
  return state.walksData?.venueToStop?.[state.venueId]?.[stopId];
}
function venueWalkToPlace(placeId){
  return state.walksData?.venueToPlace?.[state.venueId]?.[placeId];
}
function sessionEndInfo(event, session){
  if(session.status === 'cancelled') return {kind:'cancelled', min:null};
  if(session.endOfficial) return {kind:'official', min:parseHm(session.endOfficial)};
  if(session.start && event.runtimeMin) return {kind:'estimated', min:parseHm(session.start)+event.runtimeMin};
  return {kind:'unknown', min:null};
}
function nowMin(){
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Seoul', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date());
  const hour = Number(parts.find(p => p.type === 'hour').value);
  const minute = Number(parts.find(p => p.type === 'minute').value);
  return hour*60 + minute;
}
function setBanner(el, text, kind){
  el.hidden = !text;
  el.textContent = text || '';
  el.className = 'banner' + (kind ? ' '+kind : '');
}
function applyStaticText(){
  document.documentElement.lang = state.lang;
  document.title = t('title');
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if(el.hasAttribute('data-i18n-html')) el.innerHTML = t(key);
    else el.textContent = t(key);
  });
  $('#lang-ko').setAttribute('aria-pressed', state.lang === 'ko' ? 'true' : 'false');
  $('#lang-en').setAttribute('aria-pressed', state.lang === 'en' ? 'true' : 'false');
}

async function loadJson(path){
  const res = await fetch(path, {cache:'no-store'});
  if(!res.ok) throw new Error(path+' '+res.status);
  return res.json();
}

function formatUpdated(value){
  return (value || '').replace('T',' ').replace('+09:00',' KST');
}

function renderStatus(){
  const pill = $('#data-pill');
  const banner = $('#data-banner');
  if(!state.loadOk){
    pill.textContent = t('pillLoadFail');
    setBanner(banner, t('loadFail'), 'bad');
    return;
  }
  const updated = (state.statusData && state.statusData.updatedAt) || state.eventsData.updatedAt || '';
  const venue = currentVenue();
  if(venue){
    const gate = loc(venue, 'nearestGateKo', 'nearestGateEn');
    $('#hero-venue').textContent = loc(venue, 'nameKo', 'nameEn')+(gate ? ' · '+gate : '');
  }else{
    $('#hero-venue').textContent = '—';
  }
  if(state.statusData && state.statusData.ok === false){
    pill.textContent = t('pillFail')+' · '+(state.eventsData.checkedAt || '');
    setBanner(banner, t('refreshFail')+' '+t('updatedAt')+' '+formatUpdated(updated), 'bad');
    return;
  }
  pill.textContent = t('pillOk')+' · '+(state.eventsData.checkedAt || formatUpdated(updated).slice(0,10));
  setBanner(banner, '', '');
}

function renderSelectedBar(){
  const bar = $('#selected-bar');
  const event = currentEvent();
  const session = currentSession();
  if(!event){
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const poster = $('#selected-poster');
  if(event.poster){
    poster.hidden = false;
    poster.src = event.poster;
    poster.alt = event.title;
  }else{
    poster.hidden = true;
    poster.removeAttribute('src');
  }
  $('#selected-title').textContent = event.title;
  const venue = currentVenue() || {};
  const bits = [loc(venue, 'nameKo', 'nameEn')];
  const gate = loc(venue, 'nearestGateKo', 'nearestGateEn');
  if(gate) bits.push(t('nearestGate', {g:gate}));
  if(session) bits.push(prettyDate(session.date)+(session.start ? ' '+session.start : ''));
  $('#selected-meta').textContent = bits.filter(Boolean).join(' · ');
  renderRouteHint();
}

function renderRouteHint(){
  const hint = $('#route-hint');
  if(!hint) return;
  const venue = currentVenue();
  const station = currentStation();
  if(!venue || !station){
    hint.textContent = '';
    return;
  }
  const bits = [];
  const gate = loc(venue, 'nearestGateKo', 'nearestGateEn');
  const exit = loc(station, 'exitKo', 'exitEn');
  if(gate) bits.push(t('nearestGate', {g:gate}));
  if(exit) bits.push(loc(station,'nameKo','nameEn')+' '+t('stationExit', {e:exit}));
  hint.textContent = bits.join(' · ');
}

function renderVenues(){
  const box = $('#venue-list');
  box.replaceChildren();
  (state.eventsData.venues||[]).forEach(venue => {
    const count = (state.eventsData.events||[]).filter(e => e.venueId === venue.id && upcomingSessions(e).length).length;
    const label = document.createElement('label');
    label.className = 'chip'+(count ? '' : ' is-empty');
    label.innerHTML = '<input class="visually-hidden" type="radio" name="venue" value="'+venue.id+'"'+(state.venueId===venue.id?' checked':'')+'>'
      + '<strong>'+escapeHtml(loc(venue,'nameKo','nameEn'))+'</strong>'
      + '<span>'+(count ? countLabel(count, 'showCount', 'showsCount') : t('emptyVenue'))+'</span>';
    box.append(label);
  });
}

function eventPeriod(event){
  const sessions = upcomingSessions(event);
  if(!sessions.length) return '';
  const first = sessions[0].date;
  const last = sessions[sessions.length-1].date;
  const range = first === last ? prettyDate(first) : prettyDate(first)+' – '+prettyDate(last);
  return range+' · '+countLabel(sessions.length, 'sessionCount', 'sessionsCount');
}

function renderEvents(){
  const box = $('#event-list');
  const help = $('#events-help');
  box.replaceChildren();
  box.classList.remove('is-collapsed');
  if(!state.venueId){
    $('#step-events').hidden = true;
    return;
  }
  $('#step-events').hidden = false;
  const events = venueEvents();
  if(!events.length){
    help.textContent = t('noEvents');
    return;
  }
  const selected = events.find(event => event.id === state.eventId);
  const collapsed = !state.eventsOpen && !!selected;
  const visible = collapsed ? [selected] : events;
  box.classList.toggle('is-collapsed', collapsed);
  help.textContent = collapsed ? t('chosenShowHelp') : t('eventHelp');
  visible.forEach(event => {
    const label = document.createElement('label');
    label.className = 'poster-card'+(collapsed ? ' is-compact' : '');
    const poster = event.poster
      ? '<img class="poster" src="'+escapeHtml(event.poster)+'" alt="'+escapeHtml(event.title)+'">'
      : '<div class="poster-fallback">'+escapeHtml(event.artist || event.title)+'</div>';
    label.innerHTML = '<input class="visually-hidden" type="radio" name="event" value="'+event.id+'"'+(state.eventId===event.id?' checked':'')+'>'
      + poster
      + '<div class="poster-copy">'
      + '<h2>'+escapeHtml(event.title)+'</h2>'
      + '<p class="small">'+escapeHtml(event.artist)+' · '+eventPeriod(event)+'</p>'
      + '<p class="route">'+(event.runtimeMin ? t('runtimeEst', {n:event.runtimeMin}) : t('runtimeUnknown'))+'</p>'
      + '</div>';
    box.append(label);
  });
  if(collapsed && events.length > 1){
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost change-show';
    button.textContent = t('changeShow');
    button.addEventListener('click', () => {
      state.eventsOpen = true;
      renderEvents();
      scrollToStep($('#step-events'));
    });
    box.append(button);
  }
}

function renderStations(){
  const sel = $('#station');
  const keep = state.stationId;
  sel.replaceChildren();
  (state.eventsData.stations||[]).forEach(st => {
    const opt = document.createElement('option');
    opt.value = st.id;
    const exit = loc(st,'exitKo','exitEn');
    opt.textContent = loc(st,'nameKo','nameEn')+' ('+loc(st,'linesKo','linesEn')+(exit ? ' · '+exit : '')+')';
    sel.append(opt);
  });
  sel.value = keep;
}

function uniqueDates(sessions){
  return [...new Set(sessions.map(session => session.date))];
}

function renderSessions(){
  const event = currentEvent();
  const dateBox = $('#date-list');
  const timeBox = $('#session-list');
  dateBox.replaceChildren();
  timeBox.replaceChildren();
  if(!event) return;
  const sessions = upcomingSessions(event);
  const dates = uniqueDates(sessions);
  if(!state.sessionDate || !dates.includes(state.sessionDate)){
    state.sessionDate = dates[0] || '';
  }
  dates.forEach(date => {
    const label = document.createElement('label');
    label.className = 'date-chip';
    label.innerHTML = '<input class="visually-hidden" type="radio" name="session-date" value="'+date+'"'+(state.sessionDate===date?' checked':'')+'>'
      + '<span>'+prettyDate(date)+'</span>';
    dateBox.append(label);
  });
  sessions.filter(session => session.date === state.sessionDate).forEach(session => {
    const end = sessionEndInfo(event, session);
    const label = document.createElement('label');
    label.className = 'time-chip';
    const startText = session.start ? session.start : t('startUnknown');
    let endText = t('endUnknown');
    if(end.kind === 'cancelled') endText = t('cancelled');
    else if(end.kind === 'official') endText = t('endOfficial', {t:formatMin(end.min)});
    else if(end.kind === 'estimated') endText = t('endEstimated', {t:formatMin(end.min)});
    label.innerHTML = '<input class="visually-hidden" type="radio" name="session" value="'+session.id+'"'+(state.sessionId===session.id?' checked':'')+'>'
      + '<span>'+startText+' · '+endText+'</span>';
    timeBox.append(label);
  });
  $('#official-link').href = event.officialUrl;
}

function refreshEndBanner(){
  const event = currentEvent();
  const session = currentSession();
  if(!event || !session) return;
  const banner = $('#end-banner');
  if(session.status === 'cancelled'){
    setBanner(banner, t('cancelledBanner'), 'bad');
    return;
  }
  const end = sessionEndInfo(event, session);
  const note = state.lang === 'en' ? (event.runtimeNoteEn || event.runtimeNote) : event.runtimeNote;
  let msg = '';
  let kind = '';
  if(state.usingNow){
    msg = t('usingNow', {t: $('#custom-end').value || formatMin(nowMin())});
    kind = 'ok';
  }else if($('#custom-end').value && end.kind === 'unknown'){
    msg = t('endEnteredBanner', {t:$('#custom-end').value});
    kind = 'ok';
  }else if(end.kind === 'official'){
    msg = t('endOfficialBanner', {t:formatMin(end.min)});
    kind = 'ok';
  }else if(end.kind === 'estimated'){
    msg = t('endEstimatedBanner', {t:formatMin(end.min), s:session.start, n:event.runtimeMin, note:note || ''});
    kind = 'ok';
  }else{
    msg = t('endUnknownBanner', {note:note || ''});
  }
  if(isHoliday(session.date)){
    msg += ' '+t('holidayBanner', {d:prettyDate(session.date)});
    kind = '';
  }
  setBanner(banner, msg, kind);
}

function fillPlanDefaults(keepCustom){
  const event = currentEvent();
  const session = currentSession();
  if(!event || !session) return;
  const end = sessionEndInfo(event, session);
  if(!keepCustom){
    state.usingNow = false;
    if(end.min != null){
      $('#custom-end').value = formatMin(end.min).replace(t('nextDay'),'');
      const buffer = Number($('#buffer').value) || 45;
      $('#deadline').value = formatMin(end.min + buffer).replace(t('nextDay'),'');
    }else{
      $('#custom-end').value = '';
      $('#deadline').value = '';
    }
  }
  refreshEndBanner();
}

function readPlan(){
  const event = currentEvent();
  const session = currentSession();
  if(!event || !session) return t('needEvent');
  if(session.status === 'cancelled') return t('cancelledPlan');
  const custom = $('#custom-end').value;
  const deadline = $('#deadline').value;
  const buffer = Number($('#buffer').value) || 45;
  if(state.usingNow){
    state.leaveMin = nowMin() + state.eventsData.defaults.exitBufferMin;
  }else{
    if(!custom) return t('needEnd');
    state.leaveMin = parseHm(custom) + state.eventsData.defaults.exitBufferMin;
    if(session.start && parseHm(custom) < parseHm(session.start)) state.leaveMin += 1440;
  }
  if(deadline){
    state.deadlineMin = parseHm(deadline);
    if(state.deadlineMin <= (state.leaveMin - state.eventsData.defaults.exitBufferMin) % 1440) state.deadlineMin += 1440;
  }else{
    state.deadlineMin = (state.usingNow ? nowMin() : parseHm(custom)) + buffer;
  }
  state.stationId = $('#station').value;
  return '';
}

function hoursClose(hours){
  if(!hours) return {open:null, close:null};
  const open = parseHm(hours.open);
  let close = parseHm(hours.close);
  if(close != null && open != null && close <= open) close += 1440;
  return {open, close};
}

function stopEval(stop){
  const session = currentSession();
  const station = currentStation();
  const reasons = [];
  const walkFrom = venueWalkToStop(stop.id);
  const walkTo = state.walksData?.stopToStation?.[stop.id]?.[station.id];
  if(!stop.recommendable) reasons.push(t('reasonHours'));
  if(!stop.hours) reasons.push(t('reasonHours'));
  if(session && isHoliday(session.date) && !stop.holidayHoursConfirmed) reasons.push(t('reasonHoliday'));
  if(!Number.isInteger(walkFrom) || !Number.isInteger(walkTo)) reasons.push(t('reasonWalk'));
  const arrive = state.leaveMin + (walkFrom || 0);
  const leave = arrive + stop.stayMin;
  const reach = leave + (walkTo || 0);
  const {open, close} = hoursClose(stop.hours);
  if(open != null && arrive < open) reasons.push(t('reasonBeforeOpen'));
  if(close != null && arrive >= close) reasons.push(t('reasonClosedArrive', {t:stop.hours.close}));
  if(close != null && leave > close) reasons.push(t('reasonStayClose'));
  const innerClose = parseHm(state.eventsData.park.innerParkClose);
  if(stop.area === 'inner' && (state.leaveMin >= innerClose || arrive >= innerClose || leave > innerClose)){
    reasons.push(t('reasonInner'));
  }
  if(station.innerPark && (state.leaveMin >= innerClose || state.leaveMin + (venueWalkToStation(station.id)||0) > innerClose)){
    reasons.push(t('reasonInner'));
  }
  const plazaClose = parseHm(state.eventsData.park.plazaClose);
  if(stop.area === 'plaza' && leave > plazaClose) reasons.push(t('reasonPlaza'));
  if(reach > state.deadlineMin) reasons.push(t('reasonDeadline'));
  return {
    id: stop.id,
    kind: 'food',
    name: loc(stop,'nameKo','nameEn'),
    meta: loc(stop,'kindKo','kindEn')+' · '+loc(stop,'locationKo','locationEn'),
    photo: stop.photo,
    sourceUrl: stop.sourceUrl,
    checkedAt: stop.checkedAt,
    hours: stop.hours,
    hoursNote: loc(stop, 'hoursNoteKo', 'hoursNoteEn'),
    stayMin: stop.stayMin,
    walkFrom, walkTo, arrive, leave, reach, reasons,
    ok: reasons.length===0,
    visit: false
  };
}

function placeEval(place){
  const session = currentSession();
  const station = currentStation();
  const reasons = [];
  const walkFrom = venueWalkToPlace(place.id);
  const walkTo = state.walksData?.placeToStation?.[place.id]?.[station.id];
  if(!place.recommendableAfterShow) reasons.push(t('reasonHours'));
  if(!Number.isInteger(walkFrom) || !Number.isInteger(walkTo)) reasons.push(t('reasonWalk'));
  const arrive = state.leaveMin + (walkFrom || 0);
  const leave = arrive + place.stayMin;
  const reach = leave + (walkTo || 0);
  if(session && (place.closedWeekdays||[]).includes(weekdayIndex(session.date))) reasons.push(t('reasonClosed'));
  if(session && (place.holidayClosed||[]).includes(session.date)) reasons.push(t('reasonClosed'));
  const {open, close} = hoursClose(place.hours);
  if(open != null && arrive < open) reasons.push(t('reasonBeforeOpen'));
  if(close != null && arrive >= close) reasons.push(t('reasonClosedArrive', {t:place.hours.close}));
  if(place.hours && place.hours.lastAdmission && arrive > parseHm(place.hours.lastAdmission)) reasons.push(t('reasonLast'));
  if(close != null && leave > close) reasons.push(t('reasonStayClose'));
  const innerClose = parseHm(state.eventsData.park.innerParkClose);
  if(place.area === 'inner' && (state.leaveMin >= innerClose || arrive >= innerClose || leave > innerClose)){
    reasons.push(t('reasonInner'));
  }
  if(station.innerPark && (state.leaveMin >= innerClose || state.leaveMin + (venueWalkToStation(station.id)||0) > innerClose)){
    reasons.push(t('reasonInner'));
  }
  const plazaClose = parseHm(state.eventsData.park.plazaClose);
  if(place.area === 'plaza' && leave > plazaClose) reasons.push(t('reasonPlaza'));
  if(reach > state.deadlineMin) reasons.push(t('reasonDeadline'));
  return {
    id: place.id,
    kind: 'visit',
    name: loc(place,'nameKo','nameEn'),
    meta: loc(place,'summaryKo','summaryEn'),
    photo: place.photo,
    photoCredit: place.photoCredit,
    photoCreditUrl: place.photoCreditUrl,
    sourceUrl: place.sourceUrl,
    checkedAt: state.placesData.checkedAt,
    hours: place.hours,
    stayMin: place.stayMin,
    walkFrom, walkTo, arrive, leave, reach, reasons,
    ok: reasons.length===0,
    visit: true,
    note: loc(place,'afterShowNoteKo','afterShowNoteEn')
  };
}

function ranked(list){
  return [...list].sort((a,b) => {
    if(state.mode === 'visit'){
      const rel = Number(b.visit) - Number(a.visit);
      if(rel) return rel;
    }
    return (a.walkFrom||99) - (b.walkFrom||99) || a.reach - b.reach;
  });
}

function candidateEvals(){
  const foods = (state.stopsData.stops||[]).map(stopEval);
  const visits = (state.placesData.places||[]).map(placeEval);
  return foods.concat(visits);
}

function photoCreditHtml(item){
  if(!item.photoCredit) return '';
  const credit = escapeHtml(item.photoCredit);
  if(item.photoCreditUrl){
    return '<p class="photo-credit"><a href="'+escapeHtml(item.photoCreditUrl)+'" target="_blank" rel="noopener noreferrer">'+credit+'</a></p>';
  }
  return '<p class="photo-credit">'+credit+'</p>';
}

function photoHtml(item){
  if(!item.photo) return '';
  const alt = item.name || loc(item, 'nameKo', 'nameEn') || '';
  return '<img class="photo" src="'+escapeHtml(item.photo)+'" alt="'+escapeHtml(alt)+'">'+photoCreditHtml(item);
}

function placeClosedOn(place, session){
  if(!session) return true;
  if((place.closedWeekdays||[]).includes(weekdayIndex(session.date))) return true;
  if((place.holidayClosed||[]).includes(session.date)) return true;
  return false;
}

function placeOpenBeforeShow(place, session){
  if(!session || !session.start || placeClosedOn(place, session)) return false;
  const start = parseHm(session.start);
  const {open, close} = hoursClose(place.hours);
  let from = open != null ? open : 0;
  let until = start;
  if(close != null) until = Math.min(until, close);
  if(place.hours && place.hours.lastAdmission){
    until = Math.min(until, parseHm(place.hours.lastAdmission) + 1);
  }
  const park = (state.eventsData && state.eventsData.park) || {};
  if(place.area === 'inner'){
    until = Math.min(until, parseHm(park.innerParkClose || '22:00'));
  }else{
    until = Math.min(until, parseHm(park.plazaClose || '24:00'));
  }
  return until > from;
}

function visitHoursLine(place){
  const hours = place.hours ? t('hours', {o:place.hours.open, c:place.hours.close}) : '';
  const extra = [];
  if(place.hours && place.hours.lastAdmission) extra.push(t('lastAdmission', {t:place.hours.lastAdmission}));
  if((place.closedWeekdays||[]).includes(1)) extra.push(t('closedMon'));
  extra.push(place.area === 'inner' ? t('innerClose') : t('plazaClose'));
  return hours+(extra.length ? ' · '+extra.join(' · ') : '');
}

function visitWalkLine(place){
  const walk = venueWalkToPlace(place.id);
  if(!Number.isInteger(walk)) return t('reasonWalk');
  return t('walkFrom', {n:walk, src:walkSourceLabel()});
}

function visitCard(place, tag, tagMuted, noteKo, noteEn){
  const card = document.createElement('article');
  card.className = 'visit';
  const name = loc(place,'nameKo','nameEn');
  card.innerHTML = photoHtml(place)
    + '<div class="tag'+(tagMuted ? ' muted' : '')+'">'+escapeHtml(tag)+'</div>'
    + '<h2>'+escapeHtml(name)+'</h2>'
    + '<p class="small">'+escapeHtml(loc(place,'summaryKo','summaryEn'))+'</p>'
    + '<p class="route"><b>'+escapeHtml(visitWalkLine(place))+'</b> · '+escapeHtml(t('stay', {n:place.stayMin}))
    + '<br>'+visitHoursLine(place)
    + '<br>'+escapeHtml(loc(place, noteKo, noteEn))
    + '<br><a href="'+kakaoLink(name, place.lat, place.lng)+'" target="_blank" rel="noopener noreferrer">'+t('mapLink')+'</a>'
    + ' · <a href="'+place.sourceUrl+'" target="_blank" rel="noopener noreferrer">'+t('source', {d:state.placesData.checkedAt})+'</a></p>';
  return card;
}

function sortedVisitPlaces(){
  return [...(state.placesData.places||[])].sort((a,b) => {
    const aw = venueWalkToPlace(a.id);
    const bw = venueWalkToPlace(b.id);
    return (Number.isInteger(aw) ? aw : 99) - (Number.isInteger(bw) ? bw : 99);
  });
}

function setNeedEndVisible(show){
  const prompt = $('#need-end-prompt');
  const holiday = $('#holiday-note');
  const mode = $('#mode-switch');
  const optionsField = $('#options-fieldset');
  const feedback = $('#feedback');
  const excluded = $('#excluded-box');
  if(prompt) prompt.hidden = !show;
  if(show){
    if(prompt) prompt.textContent = t('needEndPrompt');
    if(holiday) holiday.hidden = true;
    if(mode) mode.hidden = true;
    if(optionsField) optionsField.hidden = true;
    if(feedback) feedback.hidden = true;
    if(excluded) excluded.hidden = true;
    $('#ranking').textContent = '';
    $('#map-note').textContent = t('needEndMap');
    $('#kakao-map').hidden = true;
    $('#map-links').replaceChildren();
  }else{
    if(mode) mode.hidden = false;
    if(optionsField) optionsField.hidden = false;
    if(feedback) feedback.hidden = false;
    if(excluded) excluded.hidden = false;
  }
}

function renderHolidayNote(){
  const note = $('#holiday-note');
  const session = currentSession();
  if(!note) return;
  if(session && isHoliday(session.date)){
    setBanner(note, t('holidayResults'), '');
  }else{
    setBanner(note, '', '');
  }
}

function renderStops(){
  const evals = candidateEvals();
  const available = ranked(evals.filter(x => x.ok));
  const blocked = evals.filter(x => !x.ok);
  setNeedEndVisible(false);
  renderHolidayNote();
  $('#ranking').textContent = t(state.mode === 'visit' ? 'rankingVisit' : 'rankingWalk', {walk: walkNote()});
  const options = $('#options');
  options.replaceChildren();
  if(!available.length){
    const empty = document.createElement('p');
    empty.className = 'small';
    empty.textContent = t('noStops');
    options.append(empty);
  }
  const src = walkSourceLabel();
  available.forEach(item => {
    const label = document.createElement('label');
    label.className = 'place';
    const hours = item.hours ? t('hours', {o:item.hours.open, c:item.hours.close}) : '';
    const slack = Math.max(0, state.deadlineMin-item.reach);
    label.innerHTML = '<input class="visually-hidden" type="radio" name="stop" value="'+item.id+'"'+(state.pick===item.id?' checked':'')+'>'
      + photoHtml(item)
      + '<span class="slack">'+t('slack', {n:slack})+'</span>'
      + '<h2>'+escapeHtml(item.name)+'</h2>'
      + (item.visit ? '<div class="tag">'+t('visitRecommended')+'</div>' : '')
      + '<p class="small">'+escapeHtml(item.meta)+'</p>'
      + '<p class="route"><b>'+t('walkFrom', {n:item.walkFrom, src})+'</b> · '+hours
      + (item.hoursNote ? '<br>'+escapeHtml(item.hoursNote) : '')
      + '<br>'+t('arrive', {t:formatMin(item.arrive)})+' · '+t('stay', {n:item.stayMin})
      + '<br>'+t('toStation', {s:loc(currentStation(),'nameKo','nameEn'), n:item.walkTo, src, t:formatMin(item.reach)})
      + '<br><a href="'+item.sourceUrl+'" target="_blank" rel="noopener noreferrer">'+t('source', {d:item.checkedAt})+'</a></p>';
    options.append(label);
  });
  const station = currentStation();
  const homeWalk = venueWalkToStation(station.id);
  const homeReach = state.leaveMin + (homeWalk || 0);
  const skip = document.createElement('label');
  skip.className = 'skip';
  skip.innerHTML = '<input class="visually-hidden" type="radio" name="stop" value="back"'+(state.pick==='back'?' checked':'')+'>'
    + '<span class="slack">'+t('slack', {n:Math.max(0, state.deadlineMin-homeReach)})+'</span>'
    + '<span>'+t('goHome', {s:loc(station,'nameKo','nameEn')})+'</span>';
  options.append(skip);

  const excluded = $('#excluded');
  excluded.replaceChildren();
  blocked.forEach(item => {
    const li = document.createElement('li');
    li.textContent = item.name+': '+item.reasons.join(', ')+'.';
    excluded.append(li);
  });
  (state.stopsData.excludedCatalog||[]).forEach(item => {
    const li = document.createElement('li');
    li.textContent = loc(item,'nameKo','nameEn')+': '+loc(item,'reasonKo','reasonEn');
    excluded.append(li);
  });
  renderFeedback(available);
  renderMap(available);
}

function renderFeedback(available){
  const station = currentStation();
  const src = walkSourceLabel();
  if(state.pick === 'back'){
    const walk = venueWalkToStation(station.id);
    const reach = state.leaveMin + walk;
    const lateInner = station.innerPark && (state.leaveMin >= parseHm('22:00') || reach > parseHm('22:00'));
    $('#feedback').textContent = lateInner
      ? t('goHomeInner', {s:loc(station,'nameKo','nameEn')})
      : t('goHomeOk', {n:walk, src, t:formatMin(reach), s:loc(station,'nameKo','nameEn'), m:state.deadlineMin-reach});
    return;
  }
  const item = (available || candidateEvals().filter(x=>x.ok)).find(x => x.id === state.pick);
  $('#feedback').textContent = item
    ? t('picked', {name:item.name, a:formatMin(item.arrive), r:formatMin(item.reach), s:loc(station,'nameKo','nameEn'), n:state.deadlineMin-item.reach})
    : t('pickOrHome');
}

function renderVisitPlaces(){
  const beforeBox = $('#visit-before');
  const afterBox = $('#visit-after');
  const afterHelp = $('#visit-after-help');
  if(!beforeBox || !afterBox) return;
  beforeBox.replaceChildren();
  afterBox.replaceChildren();
  const session = currentSession();
  const needEnd = $('#need-end-prompt');
  const planReady = state.leaveMin != null && needEnd && needEnd.hidden && !$('#step-stops').hidden;
  const recommended = planReady
    ? new Set(candidateEvals().filter(item => item.ok && item.visit).map(item => item.id))
    : new Set();
  if(afterHelp){
    afterHelp.textContent = planReady ? t('visitAfterHelp') : t('visitAfterNeedEnd');
  }
  sortedVisitPlaces().forEach(place => {
    const closed = placeClosedOn(place, session);
    const openBefore = placeOpenBeforeShow(place, session);
    const beforeTag = closed ? t('visitClosedToday') : (openBefore ? t('visitBeforeOpen') : t('visitBeforeUnavailable'));
    beforeBox.append(visitCard(
      place,
      beforeTag,
      !openBefore,
      closed ? 'afterShowNoteKo' : 'beforeShowNoteKo',
      closed ? 'afterShowNoteEn' : 'beforeShowNoteEn'
    ));
    let afterTag = t('visitAfterNeedEnd');
    let afterMuted = true;
    if(closed){
      afterTag = t('visitClosedToday');
    }else if(planReady){
      afterTag = recommended.has(place.id) ? t('visitRecommended') : t('visitNotRecommended');
      afterMuted = !recommended.has(place.id);
    }
    afterBox.append(visitCard(place, afterTag, afterMuted, 'afterShowNoteKo', 'afterShowNoteEn'));
  });
}

function showVisitPlaces(){
  if(!currentSession() || currentSession().status === 'cancelled'){
    $('#step-places').hidden = true;
    return;
  }
  $('#step-places').hidden = false;
  renderVisitPlaces();
}

function kakaoLink(name, lat, lng){
  return 'https://map.kakao.com/link/map/'+encodeURIComponent(name)+','+lat+','+lng;
}

function renderMap(available){
  const note = $('#map-note');
  const links = $('#map-links');
  const canvas = $('#kakao-map');
  links.replaceChildren();
  const venue = currentVenue();
  const station = currentStation();
  const points = [];
  if(venue) points.push({name: loc(venue,'nameKo','nameEn'), lat: venue.lat, lng: venue.lng});
  if(station) points.push({name: loc(station,'nameKo','nameEn'), lat: station.lat, lng: station.lng});
  (available||[]).forEach(item => {
    const src = item.kind === 'visit'
      ? (state.placesData.places||[]).find(p => p.id === item.id)
      : (state.stopsData.stops||[]).find(s => s.id === item.id);
    if(src) points.push({name: item.name, lat: src.lat, lng: src.lng});
  });
  points.forEach(pt => {
    const a = document.createElement('a');
    a.className = 'ghost';
    a.href = kakaoLink(pt.name, pt.lat, pt.lng);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = pt.name;
    links.append(a);
  });
  const key = (state.config && state.config.kakaoJsKey) || '';
  if(!key){
    note.textContent = t('mapNeedKey');
    canvas.hidden = true;
    return;
  }
  canvas.hidden = false;
  note.textContent = t('mapReady');
  loadKakao(key).then(() => {
    if(!state.map){
      state.map = new kakao.maps.Map(canvas, {center: new kakao.maps.LatLng(venue.lat, venue.lng), level: 5});
    }
    state.markers.forEach(marker => marker.setMap(null));
    state.markers = [];
    const bounds = new kakao.maps.LatLngBounds();
    points.forEach(pt => {
      const pos = new kakao.maps.LatLng(pt.lat, pt.lng);
      const marker = new kakao.maps.Marker({position: pos, map: state.map, title: pt.name});
      state.markers.push(marker);
      bounds.extend(pos);
    });
    if(points.length) state.map.setBounds(bounds);
    state.map.relayout();
  }).catch(() => {
    note.textContent = t('mapLoadFail');
    canvas.hidden = true;
  });
}

function kakaoReady(){
  return !!(window.kakao && window.kakao.maps && window.kakao.maps.Map);
}
function loadKakao(key){
  if(kakaoReady()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => fail(), 8000);
    const succeed = () => {
      if(settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const fail = () => {
      if(settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('kakao maps failed to load'));
    };
    const finish = () => {
      if(!window.kakao || !kakao.maps || typeof kakao.maps.load !== 'function'){
        fail();
        return;
      }
      kakao.maps.load(() => kakaoReady() ? succeed() : fail());
    };
    const existing = document.querySelector('script[data-kakao-sdk]');
    if(existing){
      if(existing.dataset.kakaoState === 'failed' || (existing.dataset.kakaoState === 'loaded' && !kakaoReady())){
        fail();
        return;
      }
      if(window.kakao && window.kakao.maps) finish();
      else{
        existing.addEventListener('load', finish);
        existing.addEventListener('error', fail);
      }
      return;
    }
    const script = document.createElement('script');
    script.dataset.kakaoSdk = '1';
    script.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey='+encodeURIComponent(key)+'&autoload=false';
    script.onload = () => {
      script.dataset.kakaoState = (window.kakao && kakao.maps) ? 'loaded' : 'failed';
      finish();
    };
    script.onerror = () => {
      script.dataset.kakaoState = 'failed';
      fail();
    };
    document.head.appendChild(script);
  });
}

function hideAfterVenue(){
  $('#step-session').hidden = true;
  $('#step-stops').hidden = true;
  $('#step-places').hidden = true;
  $('#selected-bar').hidden = true;
}
function showSessionStep(keepCustom){
  $('#step-session').hidden = false;
  renderSessions();
  fillPlanDefaults(!!keepCustom);
  renderSelectedBar();
}
function scrollToStep(el){
  if(!el) return;
  const root = document.documentElement;
  const prev = root.style.scrollBehavior;
  root.style.scrollBehavior = 'auto';
  const offset = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
  const top = el.getBoundingClientRect().top + window.scrollY - offset;
  window.scrollTo(0, Math.max(0, top));
  root.style.scrollBehavior = prev;
}
function applyPlan(){
  const err = readPlan();
  if(err){
    refreshEndBanner();
    if(err === t('needEnd')){
      showNeedEndState(false);
      return;
    }
    setBanner($('#end-banner'), err, 'bad');
    $('#step-stops').hidden = true;
    $('#step-places').hidden = true;
    return;
  }
  refreshEndBanner();
  $('#step-stops').hidden = false;
  renderStops();
  showVisitPlaces();
  renderSelectedBar();
}

function showNeedEndState(focusEnd){
  $('#step-stops').hidden = false;
  setNeedEndVisible(true);
  refreshEndBanner();
  showVisitPlaces();
  renderSelectedBar();
  if(focusEnd){
    const input = $('#custom-end');
    if(input){
      input.focus({preventScroll:true});
      input.scrollIntoView({block:'center'});
    }
  }
}

function rerenderAll(){
  applyStaticText();
  if(!state.loadOk || !state.eventsData) {
    renderStatus();
    return;
  }
  renderStatus();
  renderVenues();
  renderEvents();
  renderStations();
  if(state.eventId) showSessionStep(true);
  else renderSelectedBar();
  if(state.sessionId) maybeApplyPlan();
}

async function refreshData(){
  try{
    const [eventsData, stopsData, placesData, walksData, statusData, config] = await Promise.all([
      loadJson('data/events.json'),
      loadJson('data/stops.json'),
      loadJson('data/places.json'),
      loadJson('data/walks.json'),
      loadJson('data/status.json'),
      loadJson('data/config.json')
    ]);
    const keep = {
      venueId: state.venueId,
      eventId: state.eventId,
      sessionDate: state.sessionDate,
      sessionId: state.sessionId,
      stationId: state.stationId,
      pick: state.pick
    };
    state.eventsData = eventsData;
    state.stopsData = stopsData;
    state.placesData = placesData;
    state.walksData = walksData;
    state.statusData = statusData;
    state.config = config || state.config;
    state.loadOk = true;
    if(keep.venueId && (eventsData.venues||[]).some(v => v.id === keep.venueId)) state.venueId = keep.venueId;
    const events = venueEvents();
    if(keep.eventId && events.some(e => e.id === keep.eventId)){
      state.eventId = keep.eventId;
      const sessions = currentSessions();
      if(keep.sessionId && sessions.some(s => s.id === keep.sessionId)){
        state.sessionId = keep.sessionId;
        state.sessionDate = keep.sessionDate;
      }else if(sessions.length){
        state.sessionId = sessions[0].id;
        state.sessionDate = sessions[0].date;
      }else{
        state.eventId = '';
        state.sessionId = '';
        state.sessionDate = '';
      }
    }else{
      state.eventId = '';
      state.sessionId = '';
      state.sessionDate = '';
      state.eventsOpen = true;
    }
    state.stationId = keep.stationId;
    state.pick = keep.pick;
    rerenderAll();
  }catch(err){
    if(!state.eventsData){
      state.loadOk = false;
      applyStaticText();
      renderStatus();
    }else{
      setBanner($('#data-banner'), t('loadFail'), 'bad');
    }
  }
}

function boot(){
  applyStaticText();
  refreshData();
  const poll = () => {
    const ms = Number(state.config && state.config.pollMs) || 300000;
    setTimeout(() => { refreshData().finally(poll); }, ms);
  };
  poll();
}

function maybeApplyPlan(focusEnd){
  if(!currentSession()) return;
  if(!state.usingNow && !$('#custom-end').value){
    showNeedEndState(!!focusEnd);
    return;
  }
  applyPlan();
}

$('#lang-ko').addEventListener('click', () => {
  state.lang = 'ko';
  localStorage.setItem(LANG_KEY, 'ko');
  rerenderAll();
});
$('#lang-en').addEventListener('click', () => {
  state.lang = 'en';
  localStorage.setItem(LANG_KEY, 'en');
  rerenderAll();
});
$('#venue-list').addEventListener('change', e => {
  if(e.target.name !== 'venue') return;
  state.venueId = e.target.value;
  state.eventId = '';
  state.sessionId = '';
  state.sessionDate = '';
  state.pick = '';
  state.eventsOpen = true;
  hideAfterVenue();
  renderStatus();
  renderEvents();
});
$('#event-list').addEventListener('change', e => {
  if(e.target.name !== 'event') return;
  state.eventId = e.target.value;
  const sessions = currentSessions();
  state.sessionId = sessions[0] ? sessions[0].id : '';
  state.sessionDate = sessions[0] ? sessions[0].date : '';
  state.pick = '';
  state.eventsOpen = false;
  renderEvents();
  showSessionStep();
  maybeApplyPlan();
  scrollToStep($('#step-events'));
});
$('#date-list').addEventListener('change', e => {
  if(e.target.name !== 'session-date') return;
  state.sessionDate = e.target.value;
  const first = currentSessions().find(session => session.date === state.sessionDate);
  state.sessionId = first ? first.id : '';
  state.usingNow = false;
  state.pick = '';
  renderSessions();
  fillPlanDefaults(false);
  maybeApplyPlan();
});
$('#session-list').addEventListener('change', e => {
  if(e.target.name !== 'session') return;
  state.sessionId = e.target.value;
  const session = currentSession();
  if(session) state.sessionDate = session.date;
  state.usingNow = false;
  fillPlanDefaults(false);
  maybeApplyPlan();
});
$('#use-now').addEventListener('click', () => {
  state.usingNow = true;
  const now = nowMin();
  $('#custom-end').value = formatMin(now).replace(t('nextDay'),'');
  const buffer = Number($('#buffer').value) || 45;
  $('#deadline').value = formatMin(now + buffer).replace(t('nextDay'),'');
  setBanner($('#end-banner'), t('usingNow', {t:formatMin(now)}), 'ok');
  maybeApplyPlan();
});
$('#apply-plan').addEventListener('click', applyPlan);
$('#need-end-prompt').addEventListener('click', () => {
  const input = $('#custom-end');
  if(!input) return;
  input.focus({preventScroll:true});
  input.scrollIntoView({block:'center'});
});
$('#buffer').addEventListener('change', () => {
  if(state.usingNow){
    $('#deadline').value = formatMin(nowMin() + (Number($('#buffer').value)||45)).replace(t('nextDay'),'');
  }else if($('#custom-end').value){
    $('#deadline').value = formatMin(parseHm($('#custom-end').value) + (Number($('#buffer').value)||45)).replace(t('nextDay'),'');
  }
  maybeApplyPlan();
});
$('#custom-end').addEventListener('change', () => {
  state.usingNow = false;
  if($('#custom-end').value){
    const buffer = Number($('#buffer').value) || 45;
    $('#deadline').value = formatMin(parseHm($('#custom-end').value) + buffer).replace(t('nextDay'),'');
  }
  maybeApplyPlan();
});
$('#deadline').addEventListener('change', () => maybeApplyPlan());
$('#station').addEventListener('change', () => {
  renderRouteHint();
  maybeApplyPlan();
});
$('#options').addEventListener('change', e => {
  if(e.target.name === 'stop'){
    state.pick = e.target.value;
    renderFeedback();
  }
});
$('#options').addEventListener('click', e => {
  const link = e.target.closest('a');
  if(link) e.stopPropagation();
});
$('#step-places').addEventListener('click', e => {
  const link = e.target.closest('a');
  if(link) e.stopPropagation();
});
$('#event-list').addEventListener('click', e => {
  const link = e.target.closest('a');
  if(link) e.stopPropagation();
});
document.querySelectorAll('input[name=mode]').forEach(input => {
  input.addEventListener('change', () => {
    if(input.checked){
      state.mode = input.value;
      if(!$('#step-stops').hidden) renderStops();
    }
  });
});

boot();
