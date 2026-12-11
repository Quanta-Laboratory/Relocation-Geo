# Translation guide (guides → other languages)

English (`src/content/guides/en/`) is the source of truth. A translation is a
file with **the same filename** in `src/content/guides/<lang>/`.

Languages: `ru`, `uk`, `de`, `fr`, `he` (RTL), `ar` (RTL), `tr`, `ka`, `zh`
(Simplified Chinese), `ja`, `ko`.

## Frontmatter

| Field | What to do |
|---|---|
| `title`, `summary`, `notice` | Translate. Keep any inline HTML in `notice` (only change visible text). |
| `seoTitle` | Translate, **≤ 70 characters** (schema limit), aim ≤ 60. |
| `seoDescription` | Translate, **≤ 170 characters**, aim 120–155. |
| `faq[].q`, `faq[].a` | Translate every item. Keep the same number and order. |
| `sources[].name` | Translate the description; keep proper names recognisable. |
| `sources[].url` | Copy unchanged. |
| `lang` | Set to the target code, e.g. `lang: "de"`. |
| `category`, `parent`, `order`, `draft`, `reviewed`, `checked` | Copy unchanged. |

Quote every translated string value with double quotes (`"…"`) and escape inner
double quotes as `\"`, or use typographic quotes in the text. Never leave an
unquoted value containing `: `. The file must parse as YAML.

## Body

- Translate everything, including headings, tables, lists and callouts. Do not
  summarise, shorten, add or drop facts, numbers, dates, fees, article numbers
  or conditions. Legal meaning must be identical to the English.
- Keep Markdown structure: same headings (levels), same tables (same rows and
  columns), same order of sections.
- Links: keep every URL unchanged. Internal links stay as in the English
  (`/en/<slug>`), unless the target already exists in the target language —
  then point to `/<lang>/<slug>`. `[[wikilinks]]` stay unchanged.
- Keep HTML tags, code, URLs, email addresses and file names as is. Translate
  human-readable attribute text (`alt`, `title`, `aria-label`) and visible
  text inside inline SVG diagrams; keep SVG layout attributes unchanged.
- Anchor links to headings in the same page (`#some-heading`) must point to the
  id of the translated heading (Astro slugifies the translated text); check the
  id in the built HTML.
- If the English source has an obvious typo or broken Markdown, write the
  translation correctly and mention it in the PR body; do not edit English files.
- Amounts: keep `GEL`/`₾`, numbers and dates exactly; localise only number
  formatting where it is unambiguous.
- Official Georgian names of laws and bodies: translate using the glossary;
  keep Georgian-original titles (in Georgian script) unchanged where quoted.
- Write naturally for a native reader (no word-for-word calques). Register:
  polite-neutral — ru/uk «вы» (lowercase), de `Sie`, fr `vous`, tr `siz`,
  ja です/ます, ko 합니다/해요, zh neutral written style (您 where an address
  is needed), he/ar standard modern written language.

## Glossary

| English | ru | uk | de | fr | he | ar | tr | ka | zh | ja | ko |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Individual Entrepreneur (IE) | индивидуальный предприниматель (ИП) | фізична особа-підприємець (ФОП) | Einzelunternehmer (IE) | entrepreneur individuel (IE) | עוסק יחיד (IE) | رائد أعمال فردي (IE) | şahıs şirketi (bireysel girişimci, IE) | ინდივიდუალური მეწარმე (ი/მ) | 个人企业家（IE） | 個人事業主（IE） | 개인사업자(IE) |
| Small Business status | статус малого бизнеса | статус малого бізнесу | Kleinunternehmerstatus (Small Business) | statut de petite entreprise | מעמד עסק קטן | صفة المنشأة الصغيرة | küçük işletme statüsü | მცირე ბიზნესის სტატუსი | 小企业身份 | 小規模事業者ステータス | 소기업 지위 |
| residence permit | вид на жительство (ВНЖ) | посвідка на проживання | Aufenthaltserlaubnis | permis de séjour | אישור שהייה | تصريح إقامة | oturma izni | ბინადრობის ნებართვა | 居留许可 | 在留許可 | 체류 허가 |
| permanent residence permit | постоянный вид на жительство | посвідка на постійне проживання | Daueraufenthaltserlaubnis | permis de séjour permanent | אישור שהייה קבע | تصريح إقامة دائمة | daimi oturma izni | მუდმივი ბინადრობის ნებართვა | 永久居留许可 | 永住許可 | 영주 허가 |
| work residence permit | рабочий ВНЖ | посвідка на проживання для роботи | Aufenthaltserlaubnis zu Arbeitszwecken | permis de séjour de travail | אישור שהייה לעבודה | تصريح إقامة للعمل | çalışma amaçlı oturma izni | შრომითი ბინადრობის ნებართვა | 工作居留许可 | 就労在留許可 | 취업 체류 허가 |
| right to work (labour activity) | право на трудовую деятельность (право на работу) | право на трудову діяльність (право на роботу) | Recht auf Arbeitstätigkeit (Arbeitserlaubnis) | droit d’exercer une activité professionnelle (droit de travailler) | הזכות לעבוד | حق العمل | çalışma hakkı | შრომითი საქმიანობის უფლება | 工作权（劳动活动权） | 就労権 | 취업 권리(근로 활동 권리) |
| Public Service Hall | Дом юстиции | Будинок юстиції | Haus der Justiz (Public Service Hall) | Maison de la Justice (Public Service Hall) | בית הצדק (Public Service Hall) | دار العدالة (Public Service Hall) | Adalet Evi (Public Service Hall) | იუსტიციის სახლი | 司法之家（Public Service Hall） | 司法の家（Public Service Hall） | 법무의 집(Public Service Hall) |
| Revenue Service (RS) | Служба доходов (RS) | Служба доходів (RS) | Finanzverwaltung (Revenue Service, RS) | Service des recettes (RS) | רשות ההכנסות (RS) | مصلحة الإيرادات (RS) | Gelir İdaresi (RS) | შემოსავლების სამსახური | 税务局（RS） | 歳入庁（RS） | 국세청(RS) |
| Tax Code of Georgia | Налоговый кодекс Грузии | Податковий кодекс Грузії | Steuergesetzbuch Georgiens | Code des impôts de Géorgie | קוד המס של גאורגיה | قانون الضرائب الجورجي | Gürcistan Vergi Kanunu | საქართველოს საგადასახადო კოდექსი | 格鲁吉亚税法典 | ジョージア税法典 | 조지아 세법 |
| Law on Labour Migration | Закон о трудовой миграции | Закон про трудову міграцію | Gesetz über die Arbeitsmigration | loi sur la migration de travail | חוק הגירת העבודה | قانون هجرة العمالة | İşgücü Göçü Kanunu | კანონი შრომითი მიგრაციის შესახებ | 劳动移民法 | 労働移住法 | 노동이주법 |
| Law on the Legal Status of Aliens and Stateless Persons | Закон о правовом положении иностранцев и лиц без гражданства | Закон про правовий статус іноземців та осіб без громадянства | Gesetz über die Rechtsstellung von Ausländern und Staatenlosen | loi sur le statut juridique des étrangers et des apatrides | החוק בדבר מעמדם המשפטי של זרים וחסרי אזרחות | قانون الوضع القانوني للأجانب وعديمي الجنسية | Yabancıların ve Vatansızların Hukuki Statüsü Hakkında Kanun | კანონი უცხოელთა და მოქალაქეობის არმქონე პირთა სამართლებრივი მდგომარეობის შესახებ | 外国人和无国籍人法律地位法 | 外国人及び無国籍者の法的地位に関する法律 | 외국인 및 무국적자의 법적 지위에 관한 법률 |
| Legislative Herald (Matsne) | Законодательный вестник (Matsne) | Законодавчий вісник (Matsne) | Gesetzesanzeiger (Matsne) | Journal législatif (Matsne) | הרשומות החקיקתיות (Matsne) | الجريدة التشريعية (Matsne) | Mevzuat Bülteni (Matsne) | საკანონმდებლო მაცნე | 立法公报（Matsne） | 法令官報（Matsne） | 법령 공보(Matsne) |
| Ministry of Internal Affairs | МВД Грузии | МВС Грузії | Innenministerium | ministère de l’Intérieur | משרד הפנים | وزارة الداخلية | İçişleri Bakanlığı | შინაგან საქმეთა სამინისტრო | 内务部 | 内務省 | 내무부 |
| State Services Development Agency (formerly Public Service Development Agency, PSDA) | Агентство развития государственных услуг | Агентство розвитку державних послуг | Agentur für die Entwicklung staatlicher Dienstleistungen | Agence de développement des services publics | הסוכנות לפיתוח שירותי המדינה | وكالة تطوير الخدمات الحكومية | Devlet Hizmetlerini Geliştirme Ajansı | სახელმწიფო სერვისების განვითარების სააგენტო | 国家服务发展署 | 国家サービス開発庁 | 국가서비스개발청 |
| National Bank of Georgia | Национальный банк Грузии | Національний банк Грузії | Nationalbank Georgiens | Banque nationale de Géorgie | הבנק הלאומי של גאורגיה | البنك الوطني الجورجي | Gürcistan Ulusal Bankası | საქართველოს ეროვნული ბანკი | 格鲁吉亚国家银行 | ジョージア国立銀行 | 조지아 국립은행 |
| personal (ID) number | личный номер | особистий номер | Personennummer | numéro personnel | מספר אישי | الرقم الشخصي | kişisel numara | პირადი ნომერი | 个人识别号 | 個人番号 | 개인 번호 |
| tax residency | налоговое резидентство | податкове резидентство | Steueransässigkeit | résidence fiscale | תושבות מס | الإقامة الضريبية | vergi mukimliği | საგადასახადო რეზიდენტობა | 税务居民身份 | 税務上の居住者 | 조세 거주자 지위 |
| power of attorney | доверенность | довіреність | Vollmacht | procuration | ייפוי כוח | توكيل | vekâletname | მინდობილობა | 授权委托书 | 委任状 | 위임장 |
| apostille | апостиль | апостиль | Apostille | apostille | אפוסטיל | أبوستيل | apostil | აპოსტილი | 海牙认证（Apostille） | アポスティーユ | 아포스티유 |
| digital nomad | цифровой кочевник | цифровий кочівник | digitaler Nomade | nomade numérique | נווד דיגיטלי | الرحّال الرقمي | dijital göçebe | ციფრული მომთაბარე | 数字游民 | デジタルノマド | 디지털 노마드 |
| GEL (lari) | лари (GEL) | ларі (GEL) | Lari (GEL) | lari (GEL) | לארי (GEL) | لاري (GEL) | lari (GEL) | ლარი | 拉里（GEL） | ラリ（GEL） | 라리(GEL) |

German: the 1% Small Business tax is a tax on turnover — write „1 % Steuer auf den Umsatz“, never „Umsatzsteuer“ (= VAT). LLC: spell out once as „Gesellschaft mit beschränkter Haftung (LLC)“, not „GmbH“.

Brand and product names (Bank of Georgia, TBC, my.gov.ge, rs.ge, SOLO, etc.)
stay in their original form.

## Checks before committing

1. Frontmatter parses (YAML) and `seoTitle` ≤ 70, `seoDescription` ≤ 170.
2. Same number of `##` headings, FAQ items, sources and table rows as English.
3. `npx astro build` passes.
