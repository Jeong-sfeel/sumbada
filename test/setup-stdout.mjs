// 시험 실행 준비 파일: `npm test` 가 `node --test --import ./test/setup-stdout.mjs …` 로 불러온다 (시험 파일을 돌리는 자식 프로세스에 실린다).
// 시험 프로세스 안에서 console.log·console.info 가 표준 출력 대신 표준 오류로 나가게 한다.
// 까닭: node --test 의 자식 프로세스는 시험 결과를 표준 출력으로 부모에게 보낸다. 결과 메시지 바로 뒤에 한글 로그 줄이 같은 덩어리로 붙어 오면
// 부모가 그 줄을 다음 메시지의 길이로 읽어 'Unable to deserialize cloned data …' 로 그 시험 파일을 통째로 실패로 적는다 (Node v24.18 에서 재현).
// 서버 코드의 로그 동작과 npm start 는 바꾸지 않는다. console.error 를 거치지 않고 표준 오류에 바로 써서, console.error 를 바꿔 끼워 세는 시험에는 섞이지 않는다.
import { format } from 'node:util';

const toStderr = (...args) => { process.stderr.write(`${format(...args)}\n`); };
console.log = toStderr;
console.info = toStderr;
