# 약품 검색 중계 서버 설정 (처음 한 번)

앱의 **약품정보 → 식약처에서 검색**이 쓰는 서버입니다. 브라우저 보안 규칙 때문에 앱이 식약처 API를 직접 부를 수 없어서, 이 서버가 대신 받아 전달합니다. 인증키는 이 서버에만 저장되고 앱·GitHub에는 올라가지 않습니다.

## 1. 공공데이터포털 인증키 받기
1. https://www.data.go.kr 가입 후 로그인
2. 아래 두 API를 각각 검색해서 **활용신청** (개발계정, 자동승인)
   - `식품의약품안전처_의약품 낱알식별 정보` (필수: 이름·색·모양·각인·사진)
   - `식품의약품안전처_의약품개요정보(e약은요)` (선택: 일반의약품 효능·주의사항·보관법)
   - `식품의약품안전처_의약품 제품 허가정보` (선택: 주사제·수액·시럽·연고 등 알약이 아닌 약 검색)
3. 마이페이지 → 개발계정 → 신청한 API → **일반 인증키 (Decoding)** 값을 복사 (Encoding 키를 넣어도 동작함)
   - 승인 직후에는 키가 아직 등록되지 않았다는 오류가 날 수 있어요. 잠시 뒤 다시 시도하세요.

## 2. Cloudflare Worker 만들기 (무료)
1. https://dash.cloudflare.com 가입 후 로그인
2. **Workers & Pages → Create → Worker** → 이름 예: `handover-drug` → Deploy
3. **Edit code** → 기존 코드를 모두 지우고 `drug-proxy.js` 내용을 붙여넣기 → **Deploy**
4. Worker 화면 **Settings → Variables and Secrets → Add**
   - Type: **Secret**, Name: `SERVICE_KEY`, Value: 1-3에서 복사한 Decoding 키 → Deploy
   - (앱 주소가 `https://polaris0705.github.io`가 아니면) Type: Text, Name: `ALLOW_ORIGINS`, Value: 앱 주소
5. Worker 주소(예: `https://handover-drug.○○○.workers.dev`)를 복사

## 3. 확인
- 브라우저에서 `Worker주소/grn?item_name=타이레놀` 를 열어 JSON이 나오면 성공
- 앱 **설정 → 약품 검색 서버**에 Worker 주소를 넣고 **연결 확인** → "연결됐어요"가 나오면 끝

모든 사용자가 따로 설정하지 않게 하려면 `index.html`의 `const DRUG_API_URL = '';` 에 Worker 주소를 넣고 다시 올리면 됩니다.
