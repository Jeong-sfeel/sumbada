// 가상 데모 프로필 40명 (실존 인물과 무관). 시드가 고정이라 매번 같은 결과가 나옵니다.
import { mulberry32, hashSeed, pickOne } from '../lib/rng.js';
import { DISTRICT_NAMES } from '../lib/geo.js';
import { KEYWORDS } from '../../public/shared/labels.js';
import { SLOTS } from '../lib/time.js';

const NICK_F = ['광안리러너', '전포라떼', '해리단길산책', '영도노을', '센텀북클럽', '온천장요가', '남포필름', '송정서퍼', '부산대피아노', '기장바다향',
  '수영강자전거', '연산고양이', '사직응원단', '동래꽃길', '하단노을빛', '명지바람', '서면브런치', '태종대등대', '청사포산책', '금정산하이커'];
const NICK_M = ['해운대러닝맨', '서면드립커피', '광안대교야경', '영도스케치', '센텀코딩', '부산진캠핑', '동래국밥러버', '남포레코드', '사상클라이머', '하단기타',
  '덕천보드게임', '민락낚시꾼', '기장드라이브', '송도케이블', '수영요리사', '대연필름', '양정야구', '부경대농구', '다대포노을', '금정산등산'];

const WEEKEND = {
  러닝: '광안리 해변을 달리고', 전시: '전시를 보러 다니고', 카페: '조용한 카페를 찾아다니고', 맛집: '새로운 맛집을 찾아다니고',
  영화: '영화관에 가고', 독서: '책을 읽고', 등산: '금정산이나 장산에 오르고', 요가: '요가를 하고', 게임: '친구들과 게임을 하고',
  음악: '좋아하는 음악을 듣고', 여행: '근교로 짧은 여행을 떠나고', 사진: '필름 카메라로 사진을 찍고', 요리: '집에서 요리를 하고',
  야구: '사직에서 야구를 보고', 서핑: '송정에서 서핑을 하고', 드라이브: '해안도로를 드라이브하고', 반려동물: '강아지와 산책하고',
  클라이밍: '클라이밍장에 가고', 보드게임: '보드게임 카페에 가고', 와인: '와인 한 잔을 즐기고',
};
const TRAIT_SENT = {
  E: '처음 만나도 금방 편해지는 편이에요.', I: '조용히 오래 이야기 나누는 걸 좋아해요.',
  J: '약속은 미리 정해 두는 계획형이에요.', P: '그날 기분 따라 움직이는 즉흥파예요.',
};
const IDEAL = {
  often: '연락을 자주 주고받는', sometimes: '적당한 거리감을 지키는', rarely: '각자의 시간을 존중하는',
  active: '같이 새로운 곳을 다니는 걸 좋아하는', calm: '조용한 데이트를 좋아하는', mixed: '어떤 데이트든 즐길 줄 아는',
};
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function sample(rng, list, n) {
  const pool = [...list];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  return out;
}

export function buildDemoProfiles() {
  const rng = mulberry32(hashSeed('sumbada-seed'));
  const out = [];
  for (let i = 0; i < 40; i++) {
    const female = i % 2 === 0;
    const nickname = female ? NICK_F[i / 2] : NICK_M[(i - 1) / 2];
    const age = 21 + Math.floor(rng() * 9); // 21~29
    const jobType = i % 4 < 2 ? 'student' : 'worker';
    const district = DISTRICT_NAMES[(Math.floor(i / 2) * 7 + (i % 2) * 3) % DISTRICT_NAMES.length]; // 성별마다 16개 구·군 모두
    const keywords = sample(rng, KEYWORDS, 3 + Math.floor(rng() * 3));
    const traits = {
      ei: rng() < 0.5 ? 'E' : 'I', jp: rng() < 0.5 ? 'J' : 'P',
      ft: rng() < 0.5 ? 'F' : 'T', hs: rng() < 0.5 ? 'H' : 'S',
    };
    const vals = { contact: pickOne(rng, ['often', 'sometimes', 'rarely']), date: pickOne(rng, ['active', 'calm', 'mixed']) };
    const lifestyle = { drink: pickOne(rng, ['no', 'sometimes', 'often']), smoke: rng() < 0.85 ? 'no' : 'yes' };
    const pref = { ageMin: age - (2 + Math.floor(rng() * 3)), ageMax: age + (2 + Math.floor(rng() * 3)) };
    const availability = {};
    for (const d of sample(rng, DAYS, 2 + Math.floor(rng() * 3))) availability[d] = sample(rng, SLOTS, 1 + Math.floor(rng() * 2));
    const verified = i % 10 < 3;
    const jobWord = jobType === 'student' ? '대학생' : '직장인';
    const intro = `안녕하세요! ${district}에서 지내는 ${age}살 ${jobWord}이에요. 주말엔 ${WEEKEND[keywords[0]]}, ${keywords[1]} 이야기라면 밤새 할 수 있어요. ${TRAIT_SENT[traits.ei]} ${TRAIT_SENT[traits.jp]}`;
    const idealType = `${IDEAL[vals.contact]} 사람, ${IDEAL[vals.date]} 사람이면 좋겠어요. ${keywords[2]}를 같이 즐길 수 있다면 더 좋고요.`;
    out.push({
      nickname, gender: female ? 'F' : 'M', seeking: female ? 'M' : 'F', birth_year: 2026 - age, district, job_type: jobType,
      badge_type: verified ? (jobType === 'student' ? 'school' : 'company') : null, badge_verified: verified ? 1 : 0,
      intro, ideal_type: idealType, keywords, traits, vals, lifestyle, pref, availability,
    });
  }
  return out;
}
