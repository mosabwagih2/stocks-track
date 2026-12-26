import { english } from '@/femini/i18n/tr';

/**
 * A colour's dot from its name alone: Arabic or English, any spelling, one colour or several («احمر تطعيم اسود» is half red,
 * half black). It is display only: it never changes a colour's name, its code or how the pickup is matched.
 * The spellings and the split rules started from the shared colour dictionary of the Vendoor automations (n8n) and grew here.
 *
 * One row per colour: hex, then every spelling. Spellings are compared after `norm`: no hamza / taa marbuta / yaa differences,
 * no «ال», no spaces, so one spelling of each is enough.
 */
const DICT: [string, string][] = [
  // black, white, off-white
  ['#1e1b24', 'black|blak|blk|noir|jet|jet black|onyx|اسود|سوداء|سودا|سود|اسوود|بلاك|نوار|اسود ملكي'],
  ['#ffffff', 'white|wihte|whit|whte|wht|snow|snow white|pure white|ابيض|اببض|بيضاء|بيضا|وايت|ثلجي|ابيض ثلجي|ناصع|ابيض ناصع'],
  ['#f6f1e4', 'off white|offwhite|ivory|ecru|eggshell|اوف وايت|اوفوايت|اوف ويت|عاجي|ايفوري|ايكرو|اكرو'],
  ['#f3e8cf', 'warm off white|off white warm|sugar|سكري|ابيض سكري|سكري ابيض'],
  ['#f4e6c3', 'cream|creme|creamy|كريمي|كريم|كريمه|كريمي فاتح'],
  ['#efe6d8', 'pearl|لؤلؤي|لولي|لؤلؤ|بيرل'],
  ['#efe3cc', 'vanilla|فانيليا|فانيلا|فانيلي'],
  ['#fbfaf5', 'milky|milk|حليبي|لبن'],
  // grey
  ['#bdbcc4', 'gray|gry|رمادي|رماديه|جراي|جري|رمادى'],
  ['#c9c8ce', 'gray marl|grey marl|marl gray|marl grey|marl|melange|heather gray|heather grey|shiny gray|shiny grey|shania gray|shania|رمادي شانيه|شانيه|ميلانج|رمادي ميلانج|رمادي ميلنج|ميلنج'],
  ['#7d7c85', 'grey|رصاصي|رصاص|رصاصى'],
  ['#4a4a52', 'charcoal|anthracite|graphite|فحمي|فحم|شاركول|انتراسيت|جرافيت'],
  ['#5c636b', 'steel gray|steel grey|steel|iron gray|iron grey|iron|gunmetal|حديدي|ستيل|جن ميتال'],
  ['#6f6d73', 'smoke gray|smoke grey|smoke|smoky|firani|gray wash|grey wash|washed gray|washed grey|mouse gray|mouse grey|فيراني|دخاني|سموكي|سموك'],
  ['#708090', 'slate|slate gray|slate grey|سليت|اردوازي'],
  ['#b2aca3', 'stone|حجري|ستون|لون الحجر'],
  ['#a7a8a4', 'cement|concrete|اسمنتي|سمنتي|اسمنت'],
  ['#c3c7cb', 'silver|selver|slvr|metallic silver|سيلفر|فضي|فضيه|سلفر|فضى'],
  ['#8f8a7d', 'ash|ashy|رماد|اش'],
  // blue
  ['#1f2a5a', 'navy|nvy|navy blue|dark navy|dark blue|dark blu|marine|كحلي|كحليه|كحلى|نيفي|نيفي بلو|ازرق داكن|ازرق غامق|مارين'],
  ['#151a3c', 'midnight|midnight blue|كحلي غامق|ميدنايت|ازرق ليلي|ليلي'],
  ['#2f66c8', 'blue|blu|bleu|ازرق|زرقاء|زرقا|بلو|ازرء'],
  ['#a9cbe8', 'baby blue|bbl|powder blue|لبني|لبنى|بيبي بلو|بيبى بلو|بيبي بلوو|لبنيه'],
  ['#8cc5ee', 'sky|sky blue|azure|سماوي|سماويه|سماوى|سكاي|سكاي بلو|ازرق سماوي'],
  ['#c6def1', 'light blue|light baby blue|ice blue|لبني فاتح|ازرق فاتح|لايت بلو|ثلجي ازرق'],
  ['#6fa3d0', 'dark baby blue|لبني غامق'],
  ['#2546b8', 'royal blue|royal|زهري|ازرق زهري|ازرق ملكي|رويال|رويال بلو|زهرى|ازرق زهرى'],
  ['#1746d1', 'electric blue|ازرق كهربائي|كهربائي|الكتريك|الكتريك بلو'],
  ['#0f4fa8', 'cobalt|cobalt blue|كوبالت|كوبلت'],
  ['#1f4e9e', 'sapphire|sapphire blue|ياقوتي ازرق|ازرق ياقوتي|سفير|زفير'],
  ['#3d5a80', 'indigo blue|indigo|نيلي|انديجو|نيله|نيلى'],
  ['#6b8fb5', 'steel blue|dusty blue|ازرق رمادي|رمادي ازرق|داستي بلو|ازرق مطفي'],
  ['#5b7fa8', 'denim|denim blue|blue denim|jeans|jean|جينز|لون جينز|جينس|چينز'],
  ['#2b2f38', 'black denim|black jeans|جينز اسود'],
  ['#2c3e63', 'dark denim|navy denim|dark jeans|جينز كحلي|جينز غامق'],
  ['#9dbbd6', 'light denim|light blue denim|light jeans|جينز لبني|جينز فاتح'],
  ['#12606f', 'petrol|petroleum|petrol blue|teal|teel|بترولي|بترول|تيل|بترولى|ازرق بترولي|بتروللي'],
  ['#4fc3cf', 'aqua|aquamarine|aqua marine|فيروزي|اكوا|فيروز|فيروزى|اكوامارين'],
  ['#2bb8b3', 'turquoise|turquise|turkuaz|تركواز|توركواز|تركوازي|ترك واز'],
  ['#0a6ec2', 'pepsi|pepsi blue|بيبسي|ازرق بيبسي'],
  ['#22c7e6', 'cyan|سيان|سماوي نيون'],
  ['#2a7f9e', 'ocean|ocean blue|sea blue|بحري|ازرق بحري|محيطي|لون البحر'],
  ['#7189c9', 'periwinkle|cornflower|بيرونكل|بريونكل'],
  // green
  ['#2f8f4e', 'green|grn|vert|اخضر|خضراء|خضرا|جرين|اخدر|خضره'],
  ['#1f4a34', 'dark green|bottle green|forest|forest green|hunter green|اخضر غامق|اخضر داكن|زجاجي|اخضر زجاجي|زرعي|اخضر زرعي|اخضر ملكي|فورست'],
  ['#9bd39f', 'light green|اخضر فاتح|لايت جرين'],
  ['#6f7a3c', 'olive|olv|زيتي|زيتى|زيتيه|اوليف|زيتي فاتح'],
  ['#5c6b2f', 'olive green|زيتوني|زتوني|زيتونى|اوليف جرين|زيتون'],
  ['#4b5320', 'army green|army|military|military green|جيشي|عسكري|ميليتري|زيتي جيشي|زيتي غامق'],
  ['#0f7a63', 'genzari|genzary|janazary|ganzari|jinzari|جنزاري|اخضر جنزاري|جنزارى'],
  ['#0f8a5f', 'emerald|emerald green|زمردي|زمرد|اميرالد|اخضر زمردي'],
  ['#8fd3b6', 'mint|mnt|mint green|menthe|منت|مينت|منت جرين|مينت جرين|نعناعي|منتي|نعناع|مينتي|نعناعى'],
  ['#a9c97b', 'pistachio|pistache|fistuk|بستشيو|بيستاج|فستقي|فستكي|فستقى|بيستاشيو|بستاج|فستق'],
  ['#8ebf3f', 'kiwi|kiwi green|كيوي|كيوى'],
  ['#9caf88', 'sage|sage green|ميرمية|مريمية|سيج|سيدج|سيج جرين|اخضر رمادي'],
  ['#7fb83d', 'apple green|apple|تفاحي|اخضر تفاحي|تفاحى'],
  ['#a5d63f', 'lime|lime green|لايم|لايم جرين|اخضر ليموني'],
  ['#5f7f3a', 'grass|grass green|عشبي|حشيشي|اخضر عشبي'],
  ['#7a8b5a', 'moss|moss green|avocado|افوكادو|طحلبي|موس'],
  ['#00a86b', 'jade|جيد|يشمي'],
  ['#5ee65a', 'neon green|phosphoric green|اخضر فسفوري|فسفوري اخضر|نيون اخضر|اخضر نيون'],
  // yellow, orange
  ['#f2c230', 'yellow|yel|jaune|اصفر|صفراء|صفرا|يلو|اصفرر|يالو'],
  ['#dff02e', 'neon yellow|neon|phosphoric|فسفوري|فوسفوري|نيون|فسفورى|اصفر فسفوري|اصفر نيون'],
  ['#f7e58b', 'light yellow|pastel yellow|butter|butter yellow|اصفر فاتح|زبدي|زبده|باتر'],
  ['#f3e13b', 'lemon|lemon yellow|limon|لموني|ليموني|ليمون|اصفر ليموني|لمونى'],
  ['#d3a022', 'mustard|mustarda|مستردة|مسترده|مسطردة|مستارد|مستردي|مستردا|ماستر|ماسترد|خردلي'],
  ['#f6c667', 'honey yellow|sunflower|sun|شمسي|دوار الشمس'],
  ['#f07a2b', 'orange|org|orng|برتقالي|اورنج|اورانج|برتقاني|برتقالى|برتقان|بورتقالي'],
  ['#c55a1c', 'dark orange|burnt orange|برتقالي غامق|برتقالي محروق'],
  ['#fda63a', 'mango|منجاوي|مانجو|مانجا|منجاوى|منجه|منجا'],
  ['#fbb88a', 'peach|peachy|apricot|خوخي|مشمشي|بيتش|خوخى|خوخ|مشمش|بيتشي'],
  ['#e0701d', 'pumpkin|carrot|قرعي|جزري|يقطيني'],
  // red
  ['#d9262e', 'red|rouge|احمر|حمراء|حمرا|ريد|احمرر|حمره'],
  ['#8e1622', 'dark red|blood red|احمر غامق|احمر داكن|احمر دموي|دم الغزال|احمر قاني'],
  ['#6d1a2d', 'burgundy|burgandy|burgany|burgundi|bordeaux|bordo|maroon|marron|wine|wine red|نبيتي|نبيتى|عنابي|نبيذي|برجندي|بوردو|نبيتيه|مارون|عنابى|خمري|نبيذى|برغندي|نبتي'],
  ['#b11226', 'crimson|scarlet|ruby|قرمزي|ياقوتي|روبي|سكارلت|كرمزي|ياقوت'],
  ['#a4193d', 'cherry|cherry red|كرزي|كريز|شيري|تشيري|كرز'],
  ['#e8505b', 'watermelon|بطيخي|بطيخ|واتر ميلون|بطيخى'],
  ['#d83a56', 'strawberry|فراولة|فراولي|ستروبيري'],
  ['#c1121f', 'tomato|طماطمي|طماطم'],
  ['#8b1e3f', 'pomegranate|رماني|رمان|توتي احمر'],
  ['#ff7f6a', 'coral|كورال|مرجاني|كورالي|مرجان'],
  ['#b4552d', 'rust|topy|terracotta|terra cotta|brick|brick red|طوبي|طوبى|قرميدي|تراكوتا|تيراكوتا|صدئي|راست|طوبه'],
  // pink
  ['#f4b6c8', 'pink|pnk|baby pink|light pink|بينك|وردي|بمبي|ورديه|بمبى|وردى|بنك|بينك فاتح|بيبي بينك|وردي فاتح|بمبه|بينكي'],
  ['#e58fa8', 'rose|ros|روز|روزا|روزي'],
  ['#d7a1a0', 'dusty rose|dusty pink|old rose|داستي روز|داستي بينك|روز مطفي|وردي مطفي|وردي ترابي|اولد روز'],
  ['#c98f86', 'rose gold|روز جولد|روزجولد|روز جولدن'],
  ['#c2317a', 'fuchsia|fushia|fuc|fuschia|fucsia|hot pink|magenta|cerise|فوشيا|فوشي|فوشيه|ماجنتا|هوت بينك|فوشى|فوشياا|فوكسيا'],
  ['#ff4fa3', 'neon pink|بينك فسفوري|بينك نيون|فوشيا فسفوري|فوشيا نيون'],
  ['#f3a28c', 'salmon|sal|سيمون|سلموني|سالمون|simon|سلمون|سيمونى|سيموني'],
  ['#f7cfd0', 'blush|powder|powder pink|بلاش|بودري|بودره|باودر|بودرا'],
  ['#ff9eb5', 'bubblegum|bubble gum|flamingo|علكة|فلامنجو|بابل جم'],
  // purple
  ['#a97bb5', 'mauve|mouve|muve|mov|موف|موفى|موفي|موڤ'],
  ['#6f3f98', 'purple|violet|بنفسجي|بنفسجى|بيربل|فايوليت|فيوليت|بنفسج|اورجواني|ارجواني'],
  ['#4b2354', 'dark purple|eggplant|aubergine|plum|باذنجاني|بتنجاني|برقوقي|بنفسجي غامق|بلوم|موف غامق'],
  ['#c5b0e0', 'lilac|lavender|ليلكي|لافندر|ليلا|لافندور|لافيندر|ليلاكي|ليلك|لايلك'],
  ['#8e3a63', 'berry|raspberry|mulberry|توتي|توت|بيري|توت بري|راسبيري'],
  ['#5a3a7e', 'grape|عنبي|جريب'],
  // beige, sand, tan
  ['#ead9be', 'beige|beg|baige|bagie|biege|beig|بيج|بيچ|بيجى|بيجي|بيج فاتح|بييج'],
  ['#c9ae86', 'dark beige|بيج غامق|بيج داكن'],
  ['#dcc39a', 'sand|sand beige|sandy|desert|desert beige|صحراوي|رملي|رملى|ساند|رمل'],
  ['#e6c4a8', 'nude|skin|skin color|نود|لون الجلد|لحمي|جسمي|سكين|نيود|لحمى|نوود|بشري'],
  ['#d9bfa3', 'cashmere|kashmir|cashmir|كشمير|كشميري|كاشمير|كشميرى'],
  ['#a8937c', 'taupe|توب|تاوب|طوب رمادي'],
  ['#8a7f73', 'mole|mink|مينك|طحيني غامق'],
  ['#d8c49a', 'tahini|طحيني|طحينه'],
  ['#b7a57a', 'khaki|kaki|كاكي|كاكى|خاكي'],
  ['#b9925f', 'camel|gamal|gamel|جملي|كاميل|جملى|كامل'],
  ['#c49a6c', 'havana|havan|havanna|هافان|هافانا|هافانه'],
  ['#c4ad86', 'burlap|jute|خيش|خيشي'],
  ['#e8dcc6', 'linen|كتاني|كتان|لينين'],
  ['#d5b98f', 'wheat|straw|قمحي|حنطي|قمحى'],
  ['#e8d7b7', 'champagne|شامبين|شمبانيا|شامبانيا|شامبان'],
  // brown
  ['#70452d', 'brown|brn|brwon|brawn|بني|بنى|بنيه|براون|بوني'],
  ['#442a1e', 'dark brown|بني غامق|بني داكن|بنى غامق|بني محروق'],
  ['#a67c5b', 'light brown|بني فاتح|بنى فاتح'],
  ['#3d2a20', 'espresso|mocha dark|اسبريسو|بني اسبريسو'],
  ['#5b3a29', 'chocolate|choco|chocolate brown|شوكولاتة|شيكولاتة|شوكولاته|شيكولاته|شوكليت|شوكولا|شوكو'],
  ['#6b4a34', 'cocoa|cacao|كاكاو|كاكاوي'],
  ['#6f4e37', 'coffee|coffe|caffe|caffee|cafe|كافيه|كافية|قهوه|قهوي|كوفي|بن|لون القهوه|قهوائي'],
  ['#9b7355', 'mocha|moka|موكا|موكى|كافيه فاتح|لاتيه|latte|cappuccino|كابتشينو|كابوتشينو|نسكافيه'],
  ['#b5703a', 'caramel|كراميل|كرميل|كاراميل'],
  ['#b97a2b', 'hazel|honey|عسلي|عسلى|هوني|عسل'],
  ['#8d5a34', 'tobacco|cumin|كموني|تبغي|كمونى|تباكو'],
  ['#8a4b2d', 'cinnamon|قرفي|قرفه|سينامون'],
  ['#7b4a2e', 'walnut|chestnut|كستنائي|ابو فروه|جوزي|بندقي|كستنائى'],
  ['#c68642', 'cognac|tan|كونياك|تان|هافان غامق'],
  ['#4a2c2a', 'mahogany|ماهوجني|خشبي'],
  // metals
  ['#cfa349', 'gold|golden|cold|gld|جولد|ذهبي|ذهبيه|دهبي|جولدن|دهبى|ذهبى'],
  ['#a9713a', 'bronze|برونزي|برونز|برونزى'],
  ['#b4633a', 'copper|نحاسي|كوبر|نحاس|نحاسى'],
  ['#d9d7d2', 'platinum|بلاتيني|بلاتين'],
  // leather / suede alone are the colour itself
  ['#7a4a2b', 'leather|جلد|جلدي'],
];
/** Names that are several colours by themselves. */
const MANY: [string[], string][] = [
  [['#d9262e', '#f2c230', '#2f8f4e', '#2f66c8', '#a97bb5'], 'multicolor|multi color|multi|multicolour|mix color|mix|colorful|rainbow|assorted|ملون|مالتي|مالتي كلر|الوان|ميكس|متعدد الالوان|متعدد|قوس قزح|كل الالوان|الوان مختلفه|مشكل|الوان مشكله'],
  [['#c98a3d', '#2a211b'], 'tiger|leopard|cheetah|animal print|تايجر|نمري|نمر|ليوبارد|فهد|تيجر|نمرى|جلد نمر|جلد النمر'],
  [['#1e1b24', '#ffffff'], 'zebra|زيبرا|حمار وحشي|dalmatian|دلماسي'],
  [['#4b5320', '#a8937c', '#2b2f1f'], 'camouflage|camo|كاموفلاج|مموه|جيشي مموه'],
];
/** every colour's spellings, one string per colour (i18n/words.ts) */
export const COLOR_SPELLINGS = [...DICT, ...MANY].map(([, n]) => n);
const DARK = 'dark|deep|غامق|داكن|دارك|غامء|غميق'; const LIGHT = 'light|pastel|pale|soft|فاتح|لايت|باستيل|هادي|باهت';
/** Words beside a colour that are not a colour: finishes, patterns, fillers. */
const NOISE = 'stripes|stripe|striped|logo|print|printed|accents|accent|color|colour|colors|لون|اللون|mark|marks|sole|soles|نعل|trim|trimming|trimmed|lace|دانتيل|دانتل|ساده|سادة|plain|solid|shiny|glossy|لامع|لميع|matte|matt|mat|مط|مطفي|ناعم|burnished|فرنيه|suede|شمواه|ستارز|stars|star|satin|ساتان|velvet|قطيفه|قطيفة|cotton|قطن|منقوش|منقط|مقلم|مشجر|كاروهات|كارو|مربعات|ورد|قلوب|floral|dots|dotted|نقشه|نقش|مطبوع|مطبوعه|طباعه|جديد|new|شيك|ملكي|royalty|شانيه|metallic|ميتاليك|classic|كلاسيك';
/** What stands between two colours of one item. */
const SPLIT = /\s*[×✕✖*&+/\\،,|]\s*|\s+[xX]\s+|\s+[-–—]\s+|\s+(?:في|فى|علي|على|تطعيم|بتطعيم|مطعم|مطعمه|مطعمة|خطوط|بخطوط|مخطط|بحواف|حواف|بكنار|كنار|ب|علامه|علامة|وعلامه|وعلامة|مع|و|with|and|on|in|n)\s+/;

/** One way to write a word: no tashkeel, tatweel, hamza, taa marbuta or alef maqsura differences, چ ڤ as ج ف. */
const norm = (v: string) => v.toLowerCase().replace(/[\u064B-\u065F\u0670\u0640\u200e\u200f]/g, '').replace(/چ/g, 'ج').replace(/ڤ/g, 'ف').replace(/[إأآٱ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/['’`.]/g, '').replace(/\s+/g, ' ').trim();
const bare = (w: string) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);
const compact = (v: string) => norm(v).split(' ').filter(Boolean).map(bare).join('');
const words = (list: string) => new Set(list.split('|').map(compact));

const COLOR = new Map<string, string[]>();
for (const [hex, names] of DICT) for (const n of names.split('|')) { const k = compact(n); if (!COLOR.has(k)) COLOR.set(k, [hex]); }
for (const [hexes, names] of MANY) for (const n of names.split('|')) COLOR.set(compact(n), hexes);
const DARKS = words(DARK); const LIGHTS = words(LIGHT); const NOISES = words(NOISE);
const PLAIN = new Set(['#1e1b24', '#ffffff', '#bdbcc4', '#7d7c85', '#2f66c8', '#2f8f4e', '#d9262e', '#f2c230', '#f07a2b', '#f4b6c8', '#6f3f98', '#70452d']);   // «Petrol Blue», «اخضر جنزاري»: the other word says more
/** the names offered while typing (the first Arabic spelling of each colour) */
export const COLOR_NAMES: string[] = [...DICT, ...MANY].map(([, n]) => n.split('|').find((x) => /[\u0621-\u064a]/.test(x))!).filter(Boolean);

const mix = (hex: string, to: number, by: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - by) + to * by).toString(16).padStart(2, '0')).join('')}`;

/** letters to change to turn one word into the other, given up on past `max` */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}
/** A typing mistake in a known name: the nearest name, only when every name that near is the same colour. */
function near(key: string): string[] | undefined {
  if (key.length < 4) return undefined;
  const max = key.length >= 8 ? 2 : 1; let best = max + 1; let hits: string[][] = [];
  for (const [k, v] of COLOR) { if (k.length < 4) continue; const n = distance(key, k, max); if (n < best) { best = n; hits = [v]; } else if (n === best && n <= max) hits.push(v); }
  return best <= max && hits.every((h) => h.join() === hits[0].join()) ? hits[0] : undefined;
}

/** One piece of a name (no separator in it) -> its colours, in the order written; [] when no word of it is a colour. */
function piece(text: string): string[] {
  const all = norm(text).split(/[\s\-_]+/).filter(Boolean).map(bare); if (!all.length) return [];
  const whole = COLOR.get(all.join('')); if (whole) return whole;
  // read the longest names first («بيبي بلو», «جينز اسود»), then the words left, each with the «غامق» / «فاتح» beside it
  const found: { hex: string[]; plain: boolean }[] = []; let next = 0; const rest: string[] = [];
  for (let i = 0; i < all.length;) {
    let took = 0;
    for (let n = Math.min(4, all.length - i); n >= 1 && !took; n--) {
      const k = all.slice(i, i + n).join('');
      if (n === 1 && (DARKS.has(k) || LIGHTS.has(k))) { const by = DARKS.has(k) ? 0.35 : -0.45; const last = found[found.length - 1]; if (last && i > 0) last.hex = last.hex.map((h) => shade(h, by)); else next = by; took = 1; break; }
      if (n === 1 && NOISES.has(k)) { took = 1; break; }
      const c = COLOR.get(k) ?? (n === 1 && k.startsWith('و') && k.length > 4 ? COLOR.get(k.slice(1)) : undefined) ?? (n === 1 && k.startsWith('ب') && k.length > 4 ? COLOR.get(k.slice(1)) : undefined);
      if (c) { found.push({ hex: next ? c.map((h) => shade(h, next)) : c, plain: c.length === 1 && PLAIN.has(c[0]) }); next = 0; took = n; }
    }
    if (!took) { rest.push(all[i]); took = 1; }
    i += took;
  }
  if (!found.length) { const n = near(rest.join('')) ?? rest.map(near).find(Boolean); return n ? (next ? n.map((h) => shade(h, next)) : n) : []; }
  return found.length === 2 && found[0].plain !== found[1].plain && sameFamily(found[0].hex[0], found[1].hex[0]) ? found[found[0].plain ? 1 : 0].hex : found.flatMap((f) => f.hex);
}
const shade = (hex: string, by: number) => (by > 0 ? mix(hex, 0, by) : mix(hex, 255, -by));
/** «اخضر جنزاري», «Wine Red» is one colour in two words; «اسود بيج» is two colours. Told by the hue. */
function sameFamily(a: string, b: string): boolean {
  const hs = (hex: string) => { const [r, g, l] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, l); const d = mx - Math.min(r, g, l); const h = !d ? 0 : mx === r ? ((g - l) / d + 6) % 6 : mx === g ? (l - r) / d + 2 : (r - g) / d + 4; return { h: h * 60, s: mx ? d / mx : 0 }; };
  const x = hs(a); const y = hs(b); if (x.s < 0.2 || y.s < 0.2) return x.s < 0.2 && y.s < 0.2 && Math.abs(parseInt(a.slice(1, 3), 16) - parseInt(b.slice(1, 3), 16)) < 90;
  const d = Math.abs(x.h - y.h); return Math.min(d, 360 - d) <= 45;
}

const cache = new Map<string, string[]>();
/** The colours a name says, in the order written (at most 6): one hex, several for «احمر تطعيم اسود», [] when it says none. */
export function colorsOf(name: string): string[] {
  const raw = String(name ?? ''); const hit = cache.get(raw); if (hit) return hit;
  const text = norm(raw).replace(/off\s*[-–—_]?\s*white/g, 'off white').replace(/اوف\s*[-–—_]?\s*وايت/g, 'اوف وايت')
    .replace(/(?<=[\u0621-\u064a])x(?=[\u0621-\u064a])/g, ' x ').replace(/\d*شريط/g, ' تطعيم ').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  let out = COLOR.get(compact(text)) ?? [];
  if (!out.length) out = [...new Set(` ${text} `.split(SPLIT).flatMap((p) => piece(p)))].slice(0, 6);
  // «باندل خمس قطع» names no colour: it is a pack of several
  if (!out.length && /(باندل|بندل|bundle|pack|بكج|طقم الوان)/.test(text)) out = MANY[0][0];
  if (cache.size > 2000) cache.clear(); cache.set(raw, out); return out;
}

/** The CSS background of a dot: a plain colour, halves for two (the first one where reading starts), equal slices for more. */
export function dotBackground(hexes: string[]): string {
  if (hexes.length < 2) return hexes[0] ?? UNKNOWN_DOT;
  if (hexes.length === 2) return `linear-gradient(to ${english() ? 'right' : 'left'}, ${hexes[0]} 50%, ${hexes[1]} 50%)`;
  const s = 360 / hexes.length; return `conic-gradient(${hexes.map((h, i) => `${h} ${Math.round(i * s)}deg ${Math.round((i + 1) * s)}deg`).join(', ')})`;
}
export const UNKNOWN_DOT = '#cfc2ec';

/** The same name written another way in the list («أحمر» for «احمر»): the list's own spelling, so one colour is never kept twice. */
export function knownSpelling(name: string, known: Iterable<string>): string {
  const v = name.trim().replace(/\s+/g, ' '); const list = [...known]; if (list.includes(v)) return v;
  const k = compact(v); return (k && list.find((x) => compact(x) === k)) || v;
}
