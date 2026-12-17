// 서버가 켜져 있는지 확인하는 도우미 (npm run reset 이 쓴다). 완전하지는 않다: 응답하는 서버만 잡는다.
import { connect } from 'node:net';

// 모든 주소에서 듣겠다는 뜻의 값은 접속할 대상이 아니라서 따로 확인하지 않는다 (127.0.0.1 로 이미 본다).
const WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '::0', '[::]']);

/** 확인할 주소들: 늘 127.0.0.1, 그리고 설정한 HOST 가 있고 다르면 그 주소도. */
export function probeHosts(host) {
  const hosts = ['127.0.0.1'];
  const configured = String(host ?? '').trim();
  if (configured && !WILDCARD_HOSTS.has(configured) && !hosts.includes(configured)) hosts.push(configured);
  return hosts;
}

/** host:port 에 짧게 접속해 본다. 받아 주는 프로그램이 있으면 true. */
export function tcpProbe(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (up) => { socket.destroy(); resolve(up); };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** 확인할 주소 가운데 하나라도 응답하면 true. probe 는 시험에서 바꿔 끼운다. */
export async function serverIsUp(port, host, probe = tcpProbe) {
  for (const h of probeHosts(host)) if (await probe(h, port)) return true;
  return false;
}
