// 추천 이유 — 기여도 wᵢ·(φᵢ−0.5) 상위 항목을 사람이 읽는 문장으로
import { FEATURE_KEYS, FEATURE_LABELS, TRAIT_AXES, VALUE_OPTIONS, JOB_LABELS, BADGE_LABELS } from '../../public/shared/labels.js';
import { BUSAN_DISTRICTS, distanceKm } from '../lib/geo.js';

const FALLBACK = '새로운 인연을 시험해 볼게요';

function textFor(key, u, c, phi = {}) {
  switch (key) {
    case 'interest': {
      const shared = (u.keywords || []).filter((k) => (c.keywords || []).includes(k));
      if (shared.length) return `${shared.slice(0, 3).join('·')}, 관심사 ${shared.length}개가 겹쳐요`;
      return '관심사 결이 비슷해요';
    }
    case 'personality': {
      const same = Object.keys(TRAIT_AXES).filter((a) => u.traits?.[a] && u.traits[a] === c.traits?.[a]);
      if (same.length) return `${same.slice(0, 2).map((a) => TRAIT_AXES[a].options[u.traits[a]]).join('·')}인 점이 닮았어요`;
      return '성격이 잘 어울릴 것 같아요';
    }
    case 'values': {
      if (u.values?.date && u.values.date === c.values?.date) {
        return u.values.date === 'mixed' ? '어떤 데이트든 좋다는 점이 같아요' : `둘 다 ${VALUE_OPTIONS.date[u.values.date]}를 좋아해요`;
      }
      if (u.values?.contact && u.values.contact === c.values?.contact) return `연락 스타일(${VALUE_OPTIONS.contact[u.values.contact]})이 같아요`;
      return '연애관이 비슷해요';
    }
    case 'age':
      // 나이 점수는 원하는 범위 안일 때만 1, 벗어나면 1살당 0.2 씩 내려가요 (features.js ageFit)
      return phi.age >= 1 ? '원하는 나이대에 딱 맞아요' : '원하는 나이대와 가까워요';
    case 'distance': {
      if (u.district && u.district === c.district) return `둘 다 ${u.district}라 가까워요`;
      const a = BUSAN_DISTRICTS[u.district];
      const b = BUSAN_DISTRICTS[c.district];
      const km = a && b ? Math.round(distanceKm(a, b)) : null;
      return `${u.district}와 ${c.district}, ${km !== null ? `약 ${km}km로 ` : ''}가까운 편이에요`;
    }
    case 'lifestyle':
      return '음주·흡연 생활 방식이 잘 맞아요';
    case 'job':
      return `같은 ${JOB_LABELS[c.job_type] || ''}이라 일상 이야기가 잘 통할 거예요`.replace('  ', ' ');
    case 'verified':
      return `${BADGE_LABELS[c.badge_type] || '인증'} 배지가 있어요`;
    default:
      return FEATURE_LABELS[key];
  }
}

export function explain(model, phi, u, c) {
  const contrib = FEATURE_KEYS
    .map((key) => ({ key, contribution: (model.w[key] ?? 1) * ((phi[key] ?? 0.5) - 0.5) }))
    // 이 두 사람에게 실제로 좋은 항목(φ>0.5)이고 사용자가 중요하게 보는 항목(w>0)만 이유로 씁니다.
    .filter((x) => x.contribution > 1e-9 && (phi[x.key] ?? 0.5) > 0.5 && (model.w[x.key] ?? 1) > 0)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .map((x) => ({ ...x, label: FEATURE_LABELS[x.key], text: textFor(x.key, u, c, phi) }));
  if (!contrib.length) return { top: [], sentence: FALLBACK };
  return { top: contrib, sentence: contrib.map((t) => t.text).join('. ') + '.' };
}
