/**
 * 인계 메모 – 식약처 약품 검색 중계 서버 (Cloudflare Workers)
 *
 * 하는 일
 *  - 앱(GitHub Pages)에서 오는 요청을 공공데이터포털 식약처 API로 대신 전달하고, 인증키는 여기서만 붙입니다.
 *  - 브라우저 보안 규칙(CORS) 때문에 앱이 직접 부를 수 없는 API와 알약 사진을 받아 줍니다.
 *  - 같은 검색은 하루 동안 저장(캐시)해 두어 호출 수를 아낍니다.
 *
 * 설정 (Cloudflare 대시보드 → 이 Worker → Settings → Variables and Secrets)
 *  - SERVICE_KEY   (Secret, 필수) 공공데이터포털 일반 인증키 (Decoding 권장, Encoding도 됨)
 *  - ALLOW_ORIGINS (Text, 선택)   앱 주소. 여러 개면 쉼표로. 기본값: https://polaris0705.github.io
 *
 * 주소
 *  - /grn?item_name=타이레놀   의약품 낱알식별 정보 (이름·색·모양·각인·사진)
 *  - /easy?item_seq=…          의약품개요정보 e약은요 (일반의약품의 효능·주의사항·보관법)
 *  - /prmsn?item_name=…        의약품 제품 허가정보 (주사제·수액·시럽·연고 등 모든 허가 의약품의 성분·성상·저장방법)
 *  - /prmsn-inj?pageNo=…       허가정보 한 묶음에서 주사제만 골라 필요한 칸만 보내기 (앱의 "주사제 목록 받기"용)
 *  - /img?u=<사진 주소>          식약처 알약 사진 받기
 *  - /raw/1471000/…            식약처 API 경로를 그대로 부르기 (점검용)
 */
const ROUTES = {
  '/grn': '1471000/MdcinGrnIdntfcInfoService03/getMdcinGrnIdntfcInfoList03',
  '/easy': '1471000/DrbEasyDrugInfoService/getDrbEasyDrugList',
  '/prmsn': '1471000/DrugPrdtPrmsnInfoService08/getDrugPrdtPrmsnDtlInq08',
};
const DAY = 86400;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const allowed = (env.ALLOW_ORIGINS || 'https://polaris0705.github.io').split(',').map(s => s.trim()).filter(Boolean);
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'GET') return reply({ error: 'GET만 쓸 수 있어요' }, 405);
    if (origin && !allowed.includes(origin)) return reply({ error: '허용되지 않은 주소에서 온 요청이에요', origin }, 403);

    // 알약 사진
    if (url.pathname === '/img') {
      let u;
      try { u = new URL(url.searchParams.get('u') || ''); } catch (e) { return reply({ error: '사진 주소가 잘못됐어요' }, 400); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return reply({ error: '사진 주소가 잘못됐어요' }, 400);
      if (!/(^|\.)(mfds\.go\.kr|health\.kr)$/.test(u.hostname)) return reply({ error: '식약처·약학정보원 사진만 받을 수 있어요' }, 400);
      return cached(req, ctx, async () => {
        const r = await fetch(u.toString(), { cf: { cacheTtl: DAY * 7 } });
        if (!r.ok) return reply({ error: '사진을 받지 못했어요', status: r.status }, 502);
        return new Response(r.body, { headers: { ...cors, 'Content-Type': r.headers.get('Content-Type') || 'image/jpeg', 'Cache-Control': `public, max-age=${DAY * 7}` } });
      }, cors);
    }

    // 주사제 목록 받기: 허가정보 한 묶음(최대 100줄)을 받아 주사제만 골라 가볍게 보냄
    if (url.pathname === '/prmsn-inj') {
      if (!env.SERVICE_KEY) return reply({ error: '인증키(SERVICE_KEY)가 설정되지 않았어요' }, 500);
      const pageNo = String(Math.max(1, parseInt(url.searchParams.get('pageNo') || '1', 10) || 1));
      const rows = String(Math.min(100, Math.max(10, parseInt(url.searchParams.get('numOfRows') || '100', 10) || 100)));
      const rawKey = String(env.SERVICE_KEY).trim();
      const key = /%[0-9A-Fa-f]{2}/.test(rawKey) ? rawKey : encodeURIComponent(rawKey);
      const upstream = `https://apis.data.go.kr/${ROUTES['/prmsn']}?serviceKey=${key}&type=json&pageNo=${pageNo}&numOfRows=${rows}`;
      return cached(req, ctx, async () => {
        const r = await fetch(upstream, { headers: { Accept: 'application/json' } });
        const text = await r.text();
        let j;
        try { j = JSON.parse(text); } catch (e) { return reply({ error: '식약처 API 오류', status: r.status, detail: text.slice(0, 500) }, 502); }
        const h = j.header || (j.response && j.response.header) || {};
        if (h.resultCode && h.resultCode !== '00') return reply({ error: '식약처 API 오류', detail: `${h.resultMsg} (${h.resultCode})` }, 502);
        const body = j.body || (j.response && j.response.body) || {};
        let items = body.items || [];
        if (items && !Array.isArray(items)) items = Array.isArray(items.item) ? items.item : items.item ? [items.item] : [];
        const KEEP = ['ITEM_SEQ', 'ITEM_NAME', 'ITEM_ENG_NAME', 'ENTP_NAME', 'ETC_OTC_CODE', 'CHART', 'STORAGE_METHOD', 'PACK_UNIT', 'MAIN_ITEM_INGR', 'ATC_CODE'];
        const isInj = it => /\binj/i.test(it.ITEM_ENG_NAME || '') || /주사/.test(it.CHART || '') || /주사|주(?![가-힣])|수액/.test(it.ITEM_NAME || '');
        const out = items.filter(it => it && !/취하|취소|말소/.test(it.CANCEL_NAME || '') && isInj(it)).map(it => {
          const o = {};
          for (const k of KEEP) if (it[k] != null && it[k] !== '' && it[k] !== 'null') o[k] = String(it[k]);
          if (!o.MAIN_ITEM_INGR && it.MATERIAL_NAME) o.MATERIAL_NAME = String(it.MATERIAL_NAME).slice(0, 400);
          return o;
        });
        return new Response(JSON.stringify({ header: { resultCode: '00' }, body: { totalCount: body.totalCount || 0, pageNo: +pageNo, scanned: items.length, items: out } }), {
          headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${DAY * 7}` },
        });
      }, cors);
    }

    let target = null;
    if (ROUTES[url.pathname]) target = 'https://apis.data.go.kr/' + ROUTES[url.pathname];
    else if (url.pathname.startsWith('/raw/1471000/')) target = 'https://apis.data.go.kr' + url.pathname.slice(4);
    else if (url.pathname === '/' || url.pathname === '') return reply({ ok: true, name: '인계 메모 약품 검색 서버', key: !!env.SERVICE_KEY, keyLength: env.SERVICE_KEY ? String(env.SERVICE_KEY).trim().length : 0, keyEncoded: env.SERVICE_KEY ? /%[0-9A-Fa-f]{2}/.test(env.SERVICE_KEY) : null, routes: [...Object.keys(ROUTES), '/prmsn-inj'] });
    else return reply({ error: '없는 주소예요' }, 404);

    if (!env.SERVICE_KEY) return reply({ error: '인증키(SERVICE_KEY)가 설정되지 않았어요' }, 500);
    const q = new URLSearchParams(url.searchParams);
    q.delete('serviceKey'); q.delete('ServiceKey');
    q.set('type', 'json');
    if (!q.has('numOfRows')) q.set('numOfRows', '20');
    if (!q.has('pageNo')) q.set('pageNo', '1');
    // Decoding 키든 Encoding 키든 그대로 넣어도 되게: 이미 %xx로 인코딩된 키는 다시 인코딩하지 않음
    const rawKey = String(env.SERVICE_KEY).trim();
    const key = /%[0-9A-Fa-f]{2}/.test(rawKey) ? rawKey : encodeURIComponent(rawKey);
    const upstream = `${target}?serviceKey=${key}&${q.toString()}`;

    return cached(req, ctx, async () => {
      const r = await fetch(upstream, { headers: { Accept: 'application/json' } });
      const text = await r.text();
      const ok = r.ok && text.trim().startsWith('{');
      return new Response(ok ? text : JSON.stringify({ error: '식약처 API 오류', status: r.status, detail: text.slice(0, 500) }), {
        status: ok ? 200 : 502,
        headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': ok ? `public, max-age=${DAY * 7}` : 'no-store' },
      });
    }, cors);
  },
};

// 같은 요청은 Cloudflare 캐시에서 돌려줌 (성공한 응답만 저장)
async function cached(req, ctx, make, cors) {
  const cache = caches.default;
  const key = new Request(new URL(req.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) {
    const res = new Response(hit.body, hit);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  }
  const res = await make();
  if (res.status === 200) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
