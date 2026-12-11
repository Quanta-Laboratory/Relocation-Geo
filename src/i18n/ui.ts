// Lightweight i18n for the multilingual pilot.
//
// Only page-level chrome is translated here (Contents, Sources, breadcrumbs,
// date stamp, FAQ heading, feedback). The global Header/Nav/Footer remain in
// English for now. Article body + FAQ text live in the per-language content
// files under src/content/guides/<lang>/.
//
// To add a language: add it to LANGS, add a UI block below, add a routing page
// src/pages/<lang>/[...slug].astro, and add translated content files.

export type LangCode = 'en' | 'ka' | 'ru' | 'uk' | 'de' | 'fr' | 'he' | 'zh' | 'ja' | 'ko' | 'tr';

export interface LangMeta {
  code: LangCode;
  /** Endonym shown in the language switcher. */
  native: string;
  /** Text direction for <html dir>. */
  dir: 'ltr' | 'rtl';
  /** BCP-47 locale used for date formatting. */
  locale: string;
}

// Display order in the switcher.
export const LANGS: LangMeta[] = [
  { code: 'en', native: 'English', dir: 'ltr', locale: 'en-GB' },
  { code: 'ka', native: 'ქართული', dir: 'ltr', locale: 'ka-GE' },
  { code: 'ru', native: 'Русский', dir: 'ltr', locale: 'ru-RU' },
  { code: 'uk', native: 'Українська', dir: 'ltr', locale: 'uk-UA' },
  { code: 'de', native: 'Deutsch', dir: 'ltr', locale: 'de-DE' },
  { code: 'fr', native: 'Français', dir: 'ltr', locale: 'fr-FR' },
  { code: 'he', native: 'עברית', dir: 'rtl', locale: 'he-IL' },
  { code: 'zh', native: '简体中文', dir: 'ltr', locale: 'zh-CN' },
  { code: 'ja', native: '日本語', dir: 'ltr', locale: 'ja-JP' },
  { code: 'ko', native: '한국어', dir: 'ltr', locale: 'ko-KR' },
  { code: 'tr', native: 'Türkçe', dir: 'ltr', locale: 'tr-TR' },
];

export const LANG_MAP: Record<string, LangMeta> = Object.fromEntries(
  LANGS.map((l) => [l.code, l])
);

export function dirFor(lang: string): 'ltr' | 'rtl' {
  return LANG_MAP[lang]?.dir ?? 'ltr';
}

export function localeFor(lang: string): string {
  return LANG_MAP[lang]?.locale ?? 'en-GB';
}

export interface UIStrings {
  home: string;
  contents: string;
  inThisSection: string;
  faqHeading: string;
  sources: string;
  usefulHeading: string;
  yes: string;
  no: string;
  reviewed: string;
  checked: string;
  language: string;
  categories: Record<string, string>;
  askAi: string;
  primaryNav: string;
  supportLinks: string;
  methodology: string;
  dataIntegrity: string;
  useOfMaterials: string;
  aiDisclosure: string;
  sitemap: string;
  sourceCode: string;
  nonGov: string;
  disclaimer: string;
  developedBy: string;
  emblemAlt: string;
  homeAria: string;
}

export const UI: Record<LangCode, UIStrings> = {
  en: {
    home: 'Home',
    contents: 'Contents',
    inThisSection: 'In this section',
    faqHeading: 'Frequently asked questions',
    sources: 'Sources',
    usefulHeading: 'Is this page useful?',
    yes: 'Yes',
    no: 'No',
    reviewed: 'Last reviewed',
    checked: 'Last checked',
    language: 'Language',
    categories: {
      immigration: 'Immigration & Visa',
      work: 'Work & Business',
      tax: 'Taxes',
      students: 'Study in Georgia',
      live: 'Live in Georgia',
      about: 'About',
    },
    askAi: "Ask AI",
    primaryNav: "Primary",
    supportLinks: "Support links",
    methodology: "Methodology",
    dataIntegrity: "Data Integrity Standard",
    useOfMaterials: "Use of Materials",
    aiDisclosure: "AI Compliance Disclosure",
    sitemap: "Sitemap",
    sourceCode: "Source code (AGPL-3.0)",
    nonGov: "Relocation.ge is a <strong>non-governmental, privately-run initiative</strong>.",
    disclaimer: "Relocation.ge is an independent, privately-run open-source project. It is not affiliated with, or endorsed by, any government body. Information is structured from publicly available official publications. © Relocation.ge.",
    developedBy: "Developed by",
    emblemAlt: "National emblem of Georgia",
    homeAria: "Relocation.ge — home",
  },
  ka: {
    home: 'მთავარი',
    contents: 'შინაარსი',
    inThisSection: 'ამ განყოფილებაში',
    faqHeading: 'ხშირად დასმული კითხვები',
    sources: 'წყაროები',
    usefulHeading: 'გამოგადგათ ეს გვერდი?',
    yes: 'დიახ',
    no: 'არა',
    reviewed: 'ბოლო გადახედვა',
    checked: 'ბოლო შემოწმება',
    language: 'ენა',
    categories: {
      immigration: 'იმიგრაცია და ვიზა',
      work: 'სამუშაო და ბიზნესი',
      tax: 'გადასახადები',
      students: 'სწავლა საქართველოში',
      live: 'ცხოვრება საქართველოში',
      about: 'შესახებ',
    },
    askAi: "ჰკითხეთ AI-ს",
    primaryNav: "მთავარი ნავიგაცია",
    supportLinks: "დამხმარე ბმულები",
    methodology: "მეთოდოლოგია",
    dataIntegrity: "მონაცემთა მთლიანობის სტანდარტი",
    useOfMaterials: "მასალების გამოყენება",
    aiDisclosure: "AI-ის გამოყენების განცხადება",
    sitemap: "საიტის რუკა",
    sourceCode: "საწყისი კოდი (AGPL-3.0)",
    nonGov: "Relocation.ge არის <strong>არასამთავრობო, კერძო ინიციატივა</strong>.",
    disclaimer: "Relocation.ge დამოუკიდებელი, კერძო ღია კოდის პროექტია. ის არ არის დაკავშირებული არცერთ სახელმწიფო ორგანოსთან და არც მათ მიერ არის მოწონებული. ინფორმაცია სტრუქტურირებულია საჯაროდ ხელმისაწვდომი ოფიციალური პუბლიკაციების საფუძველზე. © Relocation.ge.",
    developedBy: "შემუშავებულია",
    emblemAlt: "საქართველოს სახელმწიფო გერბი",
    homeAria: "Relocation.ge — მთავარი",
  },
  ru: {
    home: 'Главная',
    contents: 'Содержание',
    inThisSection: 'В этом разделе',
    faqHeading: 'Часто задаваемые вопросы',
    sources: 'Источники',
    usefulHeading: 'Эта страница была полезна?',
    yes: 'Да',
    no: 'Нет',
    reviewed: 'Последняя проверка редактором',
    checked: 'Последняя автопроверка',
    language: 'Язык',
    categories: {
      immigration: 'Иммиграция и визы',
      work: 'Работа и бизнес',
      tax: 'Налоги',
      students: 'Учёба в Грузии',
      live: 'Жизнь в Грузии',
      about: 'О проекте',
    },
    askAi: "Спросить AI",
    primaryNav: "Основная навигация",
    supportLinks: "Полезные ссылки",
    methodology: "Методология",
    dataIntegrity: "Стандарт целостности данных",
    useOfMaterials: "Использование материалов",
    aiDisclosure: "Раскрытие об использовании AI",
    sitemap: "Карта сайта",
    sourceCode: "Исходный код (AGPL-3.0)",
    nonGov: "Relocation.ge — <strong>негосударственная частная инициатива</strong>.",
    disclaimer: "Relocation.ge — независимый частный проект с открытым исходным кодом. Он не связан ни с одним государственным органом и не одобрен им. Информация структурирована на основе общедоступных официальных публикаций. © Relocation.ge.",
    developedBy: "Разработано",
    emblemAlt: "Государственный герб Грузии",
    homeAria: "Relocation.ge — главная",
  },
  uk: {
    home: 'Головна',
    contents: 'Зміст',
    inThisSection: 'У цьому розділі',
    faqHeading: 'Часті запитання',
    sources: 'Джерела',
    usefulHeading: 'Чи була ця сторінка корисною?',
    yes: 'Так',
    no: 'Ні',
    reviewed: 'Останній перегляд редактором',
    checked: 'Остання автоперевірка',
    language: 'Мова',
    categories: {
      immigration: 'Імміграція та візи',
      work: 'Робота та бізнес',
      tax: 'Податки',
      students: 'Навчання в Грузії',
      live: 'Життя в Грузії',
      about: 'Про проєкт',
    },
    askAi: "Запитати AI",
    primaryNav: "Основна навігація",
    supportLinks: "Корисні посилання",
    methodology: "Методологія",
    dataIntegrity: "Стандарт цілісності даних",
    useOfMaterials: "Використання матеріалів",
    aiDisclosure: "Розкриття щодо використання AI",
    sitemap: "Карта сайту",
    sourceCode: "Вихідний код (AGPL-3.0)",
    nonGov: "Relocation.ge — <strong>недержавна приватна ініціатива</strong>.",
    disclaimer: "Relocation.ge — незалежний приватний проєкт з відкритим вихідним кодом. Він не пов’язаний з жодним державним органом і не схвалений ним. Інформацію структуровано на основі загальнодоступних офіційних публікацій. © Relocation.ge.",
    developedBy: "Розроблено",
    emblemAlt: "Державний герб Грузії",
    homeAria: "Relocation.ge — головна",
  },
  de: {
    home: 'Startseite',
    contents: 'Inhalt',
    inThisSection: 'In diesem Abschnitt',
    faqHeading: 'Häufig gestellte Fragen',
    sources: 'Quellen',
    usefulHeading: 'War diese Seite hilfreich?',
    yes: 'Ja',
    no: 'Nein',
    reviewed: 'Zuletzt geprüft',
    checked: 'Zuletzt kontrolliert',
    language: 'Sprache',
    categories: {
      immigration: 'Einwanderung & Visum',
      work: 'Arbeit & Unternehmen',
      tax: 'Steuern',
      students: 'Studium in Georgien',
      live: 'Leben in Georgien',
      about: 'Über uns',
    },
    askAi: "KI fragen",
    primaryNav: "Hauptnavigation",
    supportLinks: "Hilfreiche Links",
    methodology: "Methodik",
    dataIntegrity: "Standard für Datenintegrität",
    useOfMaterials: "Nutzung der Inhalte",
    aiDisclosure: "Offenlegung zur KI-Nutzung",
    sitemap: "Sitemap",
    sourceCode: "Quellcode (AGPL-3.0)",
    nonGov: "Relocation.ge ist eine <strong>nichtstaatliche, privat betriebene Initiative</strong>.",
    disclaimer: "Relocation.ge ist ein unabhängiges, privat betriebenes Open-Source-Projekt. Es ist mit keiner Behörde verbunden und wird von keiner Behörde unterstützt. Die Informationen beruhen auf öffentlich zugänglichen amtlichen Veröffentlichungen. © Relocation.ge.",
    developedBy: "Entwickelt von",
    emblemAlt: "Staatswappen Georgiens",
    homeAria: "Relocation.ge — Startseite",
  },
  fr: {
    home: 'Accueil',
    contents: 'Sommaire',
    inThisSection: 'Dans cette rubrique',
    faqHeading: 'Questions fréquentes',
    sources: 'Sources',
    usefulHeading: 'Cette page vous a-t-elle été utile ?',
    yes: 'Oui',
    no: 'Non',
    reviewed: 'Dernière révision',
    checked: 'Dernière vérification',
    language: 'Langue',
    categories: {
      immigration: 'Immigration et visa',
      work: 'Travail et entreprise',
      tax: 'Fiscalité',
      students: 'Étudier en Géorgie',
      live: 'Vivre en Géorgie',
      about: 'À propos',
    },
    askAi: "Demander à l’IA",
    primaryNav: "Navigation principale",
    supportLinks: "Liens utiles",
    methodology: "Méthodologie",
    dataIntegrity: "Norme d’intégrité des données",
    useOfMaterials: "Utilisation des contenus",
    aiDisclosure: "Déclaration sur l’usage de l’IA",
    sitemap: "Plan du site",
    sourceCode: "Code source (AGPL-3.0)",
    nonGov: "Relocation.ge est une <strong>initiative privée et non gouvernementale</strong>.",
    disclaimer: "Relocation.ge est un projet open source indépendant et privé. Il n’est affilié à aucun organisme public et n’est approuvé par aucun d’entre eux. Les informations sont structurées à partir de publications officielles accessibles au public. © Relocation.ge.",
    developedBy: "Développé par",
    emblemAlt: "Armoiries nationales de la Géorgie",
    homeAria: "Relocation.ge — accueil",
  },
  he: {
    home: 'דף הבית',
    contents: 'תוכן העניינים',
    inThisSection: 'בחלק זה',
    faqHeading: 'שאלות נפוצות',
    sources: 'מקורות',
    usefulHeading: 'האם הדף הזה היה מועיל?',
    yes: 'כן',
    no: 'לא',
    reviewed: 'נבדק לאחרונה',
    checked: 'עודכן לאחרונה',
    language: 'שפה',
    categories: {
      immigration: 'הגירה ואשרות',
      work: 'עבודה ועסקים',
      tax: 'מיסים',
      students: 'לימודים בגאורגיה',
      live: 'חיים בגאורגיה',
      about: 'אודות',
    },
    askAi: "שאלו את ה-AI",
    primaryNav: "ניווט ראשי",
    supportLinks: "קישורים שימושיים",
    methodology: "מתודולוגיה",
    dataIntegrity: "תקן שלמות הנתונים",
    useOfMaterials: "שימוש בתכנים",
    aiDisclosure: "גילוי נאות על שימוש ב-AI",
    sitemap: "מפת האתר",
    sourceCode: "קוד המקור (AGPL-3.0)",
    nonGov: "Relocation.ge היא <strong>יוזמה פרטית שאינה ממשלתית</strong>.",
    disclaimer: "Relocation.ge הוא פרויקט קוד פתוח עצמאי המופעל באופן פרטי. הוא אינו קשור לשום גוף ממשלתי ואינו מאושר על ידו. המידע מאורגן על סמך פרסומים רשמיים הזמינים לציבור. © Relocation.ge.",
    developedBy: "פותח על ידי",
    emblemAlt: "סמל המדינה של גאורגיה",
    homeAria: "Relocation.ge — דף הבית",
  },
  zh: {
    home: "首页",
    contents: "目录",
    inThisSection: "本栏目内容",
    faqHeading: "常见问题",
    sources: "资料来源",
    usefulHeading: "本页对您有帮助吗？",
    yes: "是",
    no: "否",
    reviewed: "最近审阅",
    checked: "最近核查",
    language: "语言",
    categories: {
      immigration: "移民与签证",
      work: "工作与创业",
      tax: "税务",
      students: "在格鲁吉亚留学",
      live: "在格鲁吉亚生活",
      about: "关于我们",
    },
    askAi: "问 AI",
    primaryNav: "主导航",
    supportLinks: "相关链接",
    methodology: "方法说明",
    dataIntegrity: "数据完整性标准",
    useOfMaterials: "内容使用规则",
    aiDisclosure: "AI 使用说明",
    sitemap: "网站地图",
    sourceCode: "源代码（AGPL-3.0）",
    nonGov: "Relocation.ge 是一个<strong>非政府的私人项目</strong>。",
    disclaimer: "Relocation.ge 是一个独立的私人开源项目，与任何政府机构均无隶属关系，也未获得其认可。信息整理自公开的官方出版物。© Relocation.ge。",
    developedBy: "开发方",
    emblemAlt: "格鲁吉亚国徽",
    homeAria: "Relocation.ge — 首页",
  },
  ja: {
    home: "ホーム",
    contents: "目次",
    inThisSection: "このセクションの記事",
    faqHeading: "よくある質問",
    sources: "出典",
    usefulHeading: "このページは役に立ちましたか？",
    yes: "はい",
    no: "いいえ",
    reviewed: "最終レビュー",
    checked: "最終確認",
    language: "言語",
    categories: {
      immigration: "移住・ビザ",
      work: "仕事・ビジネス",
      tax: "税金",
      students: "ジョージア留学",
      live: "ジョージアでの生活",
      about: "概要",
    },
    askAi: "AIに質問",
    primaryNav: "メインナビゲーション",
    supportLinks: "関連リンク",
    methodology: "調査方法",
    dataIntegrity: "データ整合性基準",
    useOfMaterials: "コンテンツの利用",
    aiDisclosure: "AI利用に関する開示",
    sitemap: "サイトマップ",
    sourceCode: "ソースコード（AGPL-3.0）",
    nonGov: "Relocation.ge は<strong>民間による非政府のプロジェクト</strong>です。",
    disclaimer: "Relocation.ge は独立した民間のオープンソースプロジェクトです。いかなる政府機関とも提携しておらず、その承認も受けていません。情報は公開されている公式刊行物をもとに整理しています。© Relocation.ge。",
    developedBy: "開発",
    emblemAlt: "ジョージアの国章",
    homeAria: "Relocation.ge — ホーム",
  },
  ko: {
    home: "홈",
    contents: "목차",
    inThisSection: "이 섹션의 글",
    faqHeading: "자주 묻는 질문",
    sources: "출처",
    usefulHeading: "이 페이지가 도움이 되었나요?",
    yes: "예",
    no: "아니요",
    reviewed: "최종 검토",
    checked: "최종 확인",
    language: "언어",
    categories: {
      immigration: "이민 및 비자",
      work: "취업 및 사업",
      tax: "세금",
      students: "조지아 유학",
      live: "조지아 생활",
      about: "소개",
    },
    askAi: "AI에게 묻기",
    primaryNav: "주요 메뉴",
    supportLinks: "관련 링크",
    methodology: "작성 방법론",
    dataIntegrity: "데이터 무결성 기준",
    useOfMaterials: "자료 이용 안내",
    aiDisclosure: "AI 사용 고지",
    sitemap: "사이트맵",
    sourceCode: "소스 코드 (AGPL-3.0)",
    nonGov: "Relocation.ge는 <strong>비정부 민간 이니셔티브</strong>입니다.",
    disclaimer: "Relocation.ge는 독립적인 민간 오픈소스 프로젝트입니다. 어떤 정부 기관과도 관련이 없으며 승인을 받지 않았습니다. 정보는 공개된 공식 간행물을 바탕으로 정리되었습니다. © Relocation.ge.",
    developedBy: "개발",
    emblemAlt: "조지아 국가 문장",
    homeAria: "Relocation.ge — 홈",
  },
  tr: {
    home: "Ana sayfa",
    contents: "İçindekiler",
    inThisSection: "Bu bölümde",
    faqHeading: "Sık sorulan sorular",
    sources: "Kaynaklar",
    usefulHeading: "Bu sayfa yararlı oldu mu?",
    yes: "Evet",
    no: "Hayır",
    reviewed: "Son inceleme",
    checked: "Son kontrol",
    language: "Dil",
    categories: {
      immigration: "Göç ve vizeler",
      work: "Çalışma ve iş",
      tax: "Vergiler",
      students: "Gürcistan'da eğitim",
      live: "Gürcistan'da yaşam",
      about: "Hakkımızda",
    },
    askAi: "Yapay zekâya sor",
    primaryNav: "Ana menü",
    supportLinks: "Faydalı bağlantılar",
    methodology: "Metodoloji",
    dataIntegrity: "Veri Bütünlüğü Standardı",
    useOfMaterials: "İçeriklerin kullanımı",
    aiDisclosure: "Yapay zekâ kullanımı beyanı",
    sitemap: "Site haritası",
    sourceCode: "Kaynak kodu (AGPL-3.0)",
    nonGov: "Relocation.ge, <strong>hükümet dışı, özel bir girişimdir</strong>.",
    disclaimer: "Relocation.ge bağımsız, özel olarak yürütülen açık kaynaklı bir projedir. Hiçbir devlet kurumuyla bağlantılı değildir ve hiçbir kurum tarafından onaylanmamıştır. Bilgiler, kamuya açık resmî yayınlardan derlenmiştir. © Relocation.ge.",
    developedBy: "Geliştiren",
    emblemAlt: "Gürcistan devlet arması",
    homeAria: "Relocation.ge — ana sayfa",
  },
};

export function ui(lang: string): UIStrings {
  return UI[(lang as LangCode)] ?? UI.en;
}
