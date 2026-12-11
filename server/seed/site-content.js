// 홈페이지 초기 문서 (CMS v1). 모든 문구는 썸바다를 위해 새로 쓴 것입니다.

export const DEFAULT_SITE_DOC = {
  settings: {
    siteName: '썸바다',
    tagline: 'AI 주선자 바다와 함께하는 부산 20대 소개팅',
    description: 'AI 주선자 바다가 가입부터 자기소개, 하루 1명 추천, 첫 만남 약속까지 챙겨 주는 부산 20대 대학생·직장인 소개팅 서비스입니다.',
    logo: '/assets/brand/logo-128.png',
    favicon: '/assets/brand/favicon-32.png',
    theme: { accent: '#CF352C', accentSoft: '#FDEDEC', ink: '#111111', tint: '#F7F7F8', dark: '#141414' },
    font: { family: 'Pretendard', baseSize: 16 },
  },
  menus: [
    { id: 'm-about', label: '바다 소개', href: '#about', newTab: false, visible: true },
    { id: 'm-steps', label: '이용 방법', href: '#steps', newTab: false, visible: true },
    { id: 'm-tracks', label: '기능·안전', href: '#tracks', newTab: false, visible: true },
    { id: 'm-board', label: '공지사항', href: '/board', newTab: false, visible: true },
    { id: 'm-faq', label: '자주 묻는 질문', href: '#faq', newTab: false, visible: true },
    { id: 'm-contact', label: '문의하기', href: '#contact', newTab: false, visible: true },
  ],
  header: {
    ctaPrimary: { label: '바다와 시작하기', href: '/signup' },
    ctaSecondary: { label: '로그인', href: '/login' },
  },
  sections: [
    {
      id: 'topbar', type: 'topbar', visible: true,
      data: {
        text: '썸바다 데모 오픈! 지금 가입하면 바다가 첫 추천을 바로 보내 드려요.',
        linkLabel: '시작하기',
        linkHref: '/signup',
        until: '',
      },
    },
    {
      id: 'hero', type: 'hero', visible: true,
      data: {
        eyebrow: '부산 20대를 위한 AI 주선자 소개팅',
        title: '스와이프는 그만,\n*주선자 바다*가\n오늘의 한 명을 소개해요',
        lead: '가입부터 자기소개, 추천, 첫 만남 약속까지.\nAI 주선자 바다가 부산에서의 설레는 만남을 끝까지 챙겨 드려요.',
        primaryLabel: '바다와 시작하기',
        primaryHref: '/signup',
        secondaryLabel: '어떻게 추천하나요?',
        secondaryHref: '#steps',
        image: '',
        facts: [
          { value: '하루 1명', label: '신중하게 고른 추천' },
          { value: '16개 구·군', label: '부산 가까운 곳에서' },
          { value: '약속까지', label: '일정·장소를 AI가 조율' },
        ],
        panelGroups: [
          { title: '바다가 챙기는 것', chips: '가입·인증 안내\n자기소개 초안\n하루 1명 추천\n추천 이유 설명\n일정·장소 조율' },
          { title: '부산 만남 스팟', chips: '서면 전포\n광안리\n해운대\n센텀시티\n부산대 앞\n경성대·부경대\n남포동' },
        ],
      },
    },
    {
      id: 'about', type: 'about', visible: true,
      data: {
        kicker: 'ABOUT BADA',
        title: '앱이 아니라,\n*주선자*가 있는 소개팅',
        lead: '썸바다의 AI 주선자 바다는 사진을 끝없이 넘기게 하지 않아요. 대화로 당신을 알아 가고, 잘 맞을 사람을 골라, 실제로 만나는 날까지 함께합니다.',
        cards: [
          { title: '등록 어시스트', items: '채팅으로 가입·인증 안내\n빠진 프로필 정보는 바다가 질문\n부산 활동 지역 확인' },
          { title: '자기소개 작성', items: '성격·취미·연애관 인터뷰\n자기소개 초안 자동 작성\n내 말투로 직접 고치기' },
          { title: '추천·후보 리스트업', items: '하루 1명 신중한 추천\n추천 이유를 함께 설명\n관심 후보 목록 정리' },
          { title: '만남 조율', items: '두 사람의 일정 비교\n중간 지점 카페·식당 추천\n공개 장소 위주의 첫 만남' },
        ],
      },
    },
    {
      id: 'steps', type: 'steps', visible: true,
      data: {
        kicker: 'HOW IT WORKS',
        title: '가입부터 첫 만남까지,\n*바다가 함께*해요',
        items: [
          { title: '가입·인증', desc: '휴대폰 인증과 부산 활동 지역 확인. 학교·회사 이메일 인증을 하면 배지가 붙어요.' },
          { title: 'AI 인터뷰', desc: '바다와 채팅하며 성격·취미·연애관을 이야기하면 자기소개 초안이 완성돼요.' },
          { title: '오늘의 추천', desc: '하루 한 명, 추천 이유와 함께 도착해요. 수락하거나 패스하면 돼요.' },
          { title: '서로 수락', desc: '두 사람이 모두 수락하면 매칭! 사이트 안에서 대화를 시작해요.' },
          { title: '약속 조율', desc: '바다가 두 사람의 가능한 시간과 중간 지점 공개 장소를 제안해요.' },
          { title: '만남', desc: '확정된 약속 장소에서 첫 만남. 연락처는 직접 나누기 전까지 비공개예요.' },
          { title: '피드백', desc: '만남 후 짧은 피드백을 남기면 바다가 다음 추천에 반영해요.' },
        ],
      },
    },
    {
      id: 'tracks', type: 'tracks', visible: true,
      data: {
        kicker: 'FEATURES',
        title: '설레는 만남,\n*안심되는 과정*',
        desc: '바다가 만남을 이끄는 기능과, 처음 보는 사람을 안심하고 만날 수 있게 하는 안전 장치를 함께 갖췄어요. 타일을 누르면 자세히 볼 수 있어요.',
        aName: 'AI 주선자 바다',
        aDesc: '가입부터 약속까지 바다가 챙기는 일',
        aTiles: [
          { title: '등록 어시스트', sub: '채팅으로 가입 안내', detail: '가입 단계마다 바다가 무엇을 입력하면 되는지 알려 줘요. 빠진 프로필 정보가 있으면 대화로 물어보고 채워 넣어요.' },
          { title: '자기소개 작성', sub: '인터뷰로 초안 완성', detail: '성격 4가지 축, 취미·관심사, 연락 스타일과 데이트 취향을 물어보고 자기소개와 이상형 요약 초안을 만들어요. 초안은 언제든 내 말투로 고칠 수 있어요.' },
          { title: '오늘의 추천', sub: '하루 1명 + 추천 이유', detail: '관심사·성격·연애관·거리 등 8가지 기준으로 가장 잘 맞을 한 명을 골라요. 왜 추천했는지 이유를 함께 보여 줘요.' },
          { title: '후보 리스트', sub: '관심 표시로 정리', detail: '바다가 정리한 후보 목록에서 검색하고, 마음에 드는 사람에게 하루 3번까지 관심을 표시할 수 있어요.' },
          { title: '약속 조율', sub: '일정 비교 + 장소 추천', detail: '두 사람의 가능한 시간을 비교해 겹치는 시간을 찾고, 두 활동 지역의 중간 지점에서 공개된 카페·식당을 추천해요.' },
        ],
        bName: '안전·신뢰',
        bDesc: '처음 만나는 사람도 안심할 수 있게',
        bTiles: [
          { title: '휴대폰 본인인증', sub: '가입할 때 필수', detail: '모든 회원은 휴대폰 인증을 거쳐 가입해요. (데모 버전에서는 실제 문자를 보내지 않고 화면에 인증번호를 보여 줘요.)' },
          { title: '학교·직장 배지', sub: '이메일 인증', detail: '학교나 회사 이메일로 인증하면 프로필에 인증 배지가 붙어요. 이메일 주소 자체는 공개되지 않아요.' },
          { title: '연락처 비공개', sub: '직접 나누기 전까지', detail: '실명과 휴대폰 번호는 상대에게 절대 보이지 않아요. 대화 중 연락처나 링크를 보내면 바다가 가려 줘요.' },
          { title: '신고·차단', sub: '대화방에서 바로', detail: '불편한 상대는 대화방에서 바로 차단하고 신고할 수 있어요. 운영자가 확인해 이용 정지 등 필요한 조치를 해요.' },
          { title: '공개 장소 추천', sub: '첫 만남은 안전하게', detail: '첫 만남 장소는 사람이 많은 공개 장소만 추천해요.' },
          { title: '메시지 필터', sub: '욕설·연락처 가림', detail: '욕설이나 개인 연락처, 외부 링크가 담긴 메시지는 자동으로 가려지고 경고가 표시돼요.' },
        ],
      },
    },
    {
      id: 'highlight', type: 'highlight', visible: true,
      data: {
        kicker: 'LEARNING',
        number: '8',
        unit: '가지',
        title: '쓸수록 정확해지는 추천,\n*바다가 스스로 배워요*',
        desc: '수락·패스·관심 표시, 그리고 만남 후 피드백까지. 바다는 당신의 선택에서 관심사·거리·성격 등 8가지 기준의 중요도를 스스로 조정해 다음 추천에 반영해요. 마이페이지에서 바다가 배운 내 취향을 그래프로 볼 수 있어요.',
        steps: [{ text: '수락·패스·관심' }, { text: '만남 후 피드백' }, { text: '다음 추천에 반영' }],
      },
    },
    {
      id: 'marquee', type: 'marquee', visible: true,
      data: {
        kicker: 'BUSAN SPOTS',
        title: '부산 어디서든, *가까운 곳*에서',
        desc: '두 사람의 활동 지역 사이, 사람 많은 공개 장소를 추천해요.',
        items: '서면 전포 카페거리\n광안리 해변\n해운대 해리단길\n센텀시티\n부산대 앞\n경성대·부경대\n남포동 BIFF광장\n동래 온천장\n연산 로터리\n송정 해변\n영도 흰여울마을\n이기대 해안길\n하단 대학가\n명지 국제신도시\n덕천\n기장 오시리아',
      },
    },
    {
      id: 'voices', type: 'voices', visible: true,
      data: {
        kicker: 'VOICES',
        title: '이런 만남을 *꿈꿔요*',
        note: '※ 서비스 소개를 위한 예시 후기입니다. 실제 이용자의 후기가 아닙니다.',
        items: [
          { quote: '사진만 넘기다 지쳤는데, 추천 이유를 읽고 나니 대화를 먼저 시작하고 싶어졌어요.', name: '광안리 사는 직장인 (예시)', meta: '27세 · 수영구' },
          { quote: '약속 잡는 게 제일 어색했는데 바다가 시간이랑 장소를 먼저 제안해 줘서 편했어요.', name: '부산대 다니는 학생 (예시)', meta: '23세 · 금정구' },
          { quote: '거리 때문에 몇 번 패스했더니 다음 날부터 가까운 사람이 추천돼서 신기했어요.', name: '해운대 사는 직장인 (예시)', meta: '28세 · 해운대구' },
          { quote: '연락처가 바로 공개되지 않아서 처음 대화할 때 마음이 놓였어요.', name: '서면 근처 대학생 (예시)', meta: '22세 · 부산진구' },
        ],
      },
    },
    {
      id: 'notice', type: 'notice', visible: true,
      data: { kicker: 'NOTICE', title: '썸바다 소식', count: '3', moreLabel: '공지 전체 보기' },
    },
    {
      id: 'faq', type: 'faq', visible: true,
      data: {
        kicker: 'FAQ',
        title: '자주 묻는 질문',
        searchPlaceholder: '궁금한 내용을 검색해 보세요 (예: 인증, 사진, 장소)',
        items: [
          { q: '부산에 살지 않아도 가입할 수 있나요?', a: '썸바다는 부산에서 생활하거나 활동하는 20대를 위한 서비스예요. 가입할 때 부산 16개 구·군 중 주로 활동하는 지역을 고르고, 부산에서 활동한다는 확인이 필요해요.' },
          { q: '휴대폰 인증 문자가 실제로 오나요?', a: '지금은 데모 버전이라 실제 문자를 보내지 않아요. 인증번호는 화면에 바로 표시돼요. 정식 서비스에서는 문자 인증으로 바뀔 예정이에요.' },
          { q: '하루에 정말 한 명만 추천받나요?', a: '네. 바다는 하루에 한 명을 신중하게 골라 추천 이유와 함께 보내 드려요. 그 밖에 후보 리스트에서 하루 3번까지 관심을 표시할 수 있어요.' },
          { q: '추천 이유는 어떻게 정해지나요?', a: '관심사, 성격, 연애관, 나이, 거리, 생활 방식, 신분, 인증 여부 등 8가지 기준에서 두 사람이 잘 맞는 부분을 찾아 설명해요.' },
          { q: '바다가 제 취향을 어떻게 배우나요?', a: '수락·패스·관심 표시와 만남 후 피드백을 바탕으로 8가지 기준의 중요도를 조금씩 조정해요. 예를 들어 "거리가 멀어요"를 이유로 여러 번 패스하면 거리를 더 중요하게 보게 돼요. 마이페이지에서 그래프로 확인할 수 있어요.' },
          { q: '프로필 사진은 언제 공개되나요?', a: '등록한 프로필 사진은 추천 카드와 후보 리스트에서 바로 보여요. 사진이 없으면 썸바다 일러스트 아바타가 대신 표시돼요.' },
          { q: '상대에게 제 연락처나 실명이 보이나요?', a: '아니요. 실명과 휴대폰 번호는 상대에게 절대 공개되지 않아요. 대화에서 연락처나 링크를 보내면 바다가 자동으로 가려요.' },
          { q: '약속 장소는 어떻게 정하나요?', a: '매칭 후 대화방에서 가능한 시간을 고르고 바다에게 요청하면, 두 사람의 활동 지역 중간쯤에 있는 공개 장소와 겹치는 시간을 제안해요. 두 사람이 모두 확정하면 약속이 잡혀요.' },
          { q: '불편한 상대를 만나면 어떻게 하나요?', a: '대화방에서 바로 차단·신고할 수 있어요. 신고는 운영자가 확인해 이용 정지 등 필요한 조치를 해요.' },
        ],
      },
    },
    {
      id: 'contact', type: 'contact', visible: true,
      data: {
        kicker: 'CONTACT',
        title: '궁금한 점이 있나요?\n*바다에게 물어보세요*',
        desc: '서비스 이용, 제휴, 안전 관련 문의를 남겨 주시면 운영자가 확인 후 연락드려요.',
        points: [{ text: '서비스 이용 문의' }, { text: '제휴·단체 문의' }, { text: '신고·안전 관련 문의' }],
        submitLabel: '문의 보내기',
        privacyNote: '문의 답변을 위해 이름과 연락처를 받으며, 처리 후 1년간 보관한 뒤 지웁니다.',
      },
    },
  ],
  footer: {
    about: 'AI 주선자 바다가 함께하는 부산 20대 소개팅 서비스',
    links: [
      { label: '공지사항', href: '/board' },
      { label: '자주 묻는 질문', href: '/#faq' },
      { label: '문의하기', href: '/#contact' },
    ],
    copyright: '© 2026 썸바다 · 에이전틱AI프로젝트 데모 서비스',
    credit: 'by AI4AX',
  },
  floatCta: { label: '바다와 시작하기', href: '/signup', visible: true },
};
