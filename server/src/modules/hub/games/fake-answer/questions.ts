/**
 * Questions for "اكدب صح" (Fake Answer).
 * Each question has a blank (____), the real answer, alternate spellings that also count as the
 * real answer, and "house lies" that bots use (and that fill the options when few players play).
 * Only well-established facts — double-check before adding new ones.
 */
export interface FakeAnswerQuestion {
  text: string;
  answer: string;
  alternates: string[];
  houseLies: string[];
}

export const FAKE_ANSWER_QUESTIONS: FakeAnswerQuestion[] = [
  { text: 'الأخطبوط عنده ____ قلوب', answer: '3', alternates: ['ثلاثة', 'تلاته', 'three'], houseLies: ['5', '2', '8'] },
  { text: 'البلد اللي فيها أكبر عدد من الأهرامات في العالم هي ____', answer: 'السودان', alternates: ['sudan'], houseLies: ['المكسيك', 'بيرو', 'الصين'] },
  { text: 'أول بلد في العالم ادّت الستات حق التصويت كانت ____', answer: 'نيوزيلندا', alternates: ['new zealand', 'نيوزلندا'], houseLies: ['فرنسا', 'السويد', 'أمريكا'] },
  { text: 'أسخن كوكب في المجموعة الشمسية هو ____', answer: 'الزهرة', alternates: ['venus', 'كوكب الزهرة'], houseLies: ['عطارد', 'المريخ', 'المشتري'] },
  { text: 'أصغر دولة في العالم هي ____', answer: 'الفاتيكان', alternates: ['vatican', 'مدينة الفاتيكان'], houseLies: ['موناكو', 'سان مارينو', 'مالطا'] },
  { text: 'الحيوان اللي بصمات صوابعه شبه بصمات الإنسان لدرجة إنها ممكن تلخبط المحققين هو ____', answer: 'الكوالا', alternates: ['koala', 'كوالا'], houseLies: ['الشمبانزي', 'الراكون', 'الباندا'] },
  { text: 'الفاكهة اللي بتطفو على وش المية لأن ربعها تقريباً هوا هي ____', answer: 'التفاح', alternates: ['تفاحة', 'apple'], houseLies: ['البطيخ', 'الموز', 'الجوافة'] },
  { text: 'جسم الإنسان البالغ فيه ____ عضمة', answer: '206', alternates: [], houseLies: ['312', '180', '250'] },
  { text: 'البلد اللي فيها أكتر عدد من البحيرات في العالم هي ____', answer: 'كندا', alternates: ['canada'], houseLies: ['فنلندا', 'روسيا', 'البرازيل'] },
  { text: 'عاصمة أستراليا هي ____', answer: 'كانبرا', alternates: ['canberra'], houseLies: ['سيدني', 'ملبورن', 'بيرث'] },
  { text: 'المعدن الوحيد اللي بيكون سايل في درجة حرارة الأوضة هو ____', answer: 'الزئبق', alternates: ['mercury', 'زيبق'], houseLies: ['الألومنيوم', 'الرصاص', 'القصدير'] },
  { text: 'أكتر غاز موجود في هوا الأرض هو ____', answer: 'النيتروجين', alternates: ['nitrogen', 'نيتروجين'], houseLies: ['الأكسجين', 'ثاني أكسيد الكربون', 'الهيليوم'] },
  { text: 'أول فيلم كرتون طويل عملته ديزني كان ____', answer: 'سنو وايت', alternates: ['snow white', 'بياض الثلج', 'سنووايت'], houseLies: ['ميكي ماوس', 'بينوكيو', 'سندريلا'] },
  { text: 'لعبة الشطرنج أصلها من ____', answer: 'الهند', alternates: ['india'], houseLies: ['الصين', 'فارس', 'اليونان'] },
  { text: 'أول بلد اخترعت الورق هي ____', answer: 'الصين', alternates: ['china'], houseLies: ['مصر', 'اليابان', 'العراق'] },
  { text: 'فريق الكورة الطايرة بيلعب في الملعب بـ ____ لاعيبة', answer: '6', alternates: ['ستة', 'سته', 'six'], houseLies: ['5', '7', '8'] },
  { text: 'أشهر فاكهة بذورها برّاها مش جواها هي ____', answer: 'الفراولة', alternates: ['strawberry', 'فراوله'], houseLies: ['التوت', 'الكيوي', 'التين'] },
  { text: 'أكبر عضو في جسم الإنسان هو ____', answer: 'الجلد', alternates: ['skin'], houseLies: ['الكبد', 'الرئة', 'المخ'] },
  { text: 'الطائر الوحيد اللي يقدر يطير لورا هو ____', answer: 'الطائر الطنان', alternates: ['الطنان', 'hummingbird', 'طائر الطنان'], houseLies: ['الخفاش', 'الهدهد', 'البطريق'] },
  { text: 'البلد اللي فيها أكتر عدد من الجزر في العالم هي ____', answer: 'السويد', alternates: ['sweden'], houseLies: ['إندونيسيا', 'الفلبين', 'اليونان'] },
  { text: 'محمد صلاح لعب في نادي ____ قبل ما يروح ليفربول على طول', answer: 'روما', alternates: ['roma', 'as roma'], houseLies: ['تشيلسي', 'فيورنتينا', 'بازل'] },
  { text: 'أول كأس عالم سنة 1930 اتلعب في ____', answer: 'أوروجواي', alternates: ['uruguay', 'الأوروغواي', 'اوروجواي'], houseLies: ['البرازيل', 'إيطاليا', 'الأرجنتين'] },
  { text: 'الهرم الأكبر في الجيزة اتبنى للملك ____', answer: 'خوفو', alternates: ['khufu'], houseLies: ['خفرع', 'منقرع', 'رمسيس'] },
  { text: 'عملة اليابان اسمها ____', answer: 'الين', alternates: ['yen', 'ين'], houseLies: ['الوون', 'اليوان', 'الروبية'] },
  { text: 'الحيوان الوطني لاسكتلندا هو ____', answer: 'اليونيكورن', alternates: ['unicorn', 'الحصان وحيد القرن', 'وحيد القرن'], houseLies: ['الأسد', 'النسر', 'الغزال'] },
  { text: 'الصندوق الأسود في الطيارة لونه في الحقيقة ____', answer: 'برتقالي', alternates: ['orange', 'البرتقالي'], houseLies: ['أسود', 'أحمر', 'أصفر'] },
  { text: 'أطول عضمة في جسم الإنسان هي عضمة ____', answer: 'الفخذ', alternates: ['الفخد', 'femur'], houseLies: ['الساق', 'العمود الفقري', 'الدراع'] },
  { text: 'أكتر بلد بتشرب شاي للفرد في العالم هي ____', answer: 'تركيا', alternates: ['turkey', 'turkiye'], houseLies: ['بريطانيا', 'الصين', 'الهند'] },
  { text: 'أم كلثوم كان لقبها ____', answer: 'كوكب الشرق', alternates: ['الست', 'سيدة الغناء العربي'], houseLies: ['قيثارة الشرق', 'نجمة الشرق', 'صوت مصر'] },
  { text: 'عبد الحليم حافظ كان لقبه ____', answer: 'العندليب الأسمر', alternates: ['العندليب'], houseLies: ['البلبل الأسمر', 'فارس الأغنية', 'ملك الرومانسية'] },
  { text: 'البحر اللي مفيهوش سمك تقريباً بسبب ملوحته العالية هو ____', answer: 'البحر الميت', alternates: ['dead sea'], houseLies: ['البحر الأحمر', 'بحر قزوين', 'البحر الأسود'] },
  { text: 'الفلين اللي بيتعمل منه سدادات الإزاز بييجي من شجرة ____', answer: 'البلوط', alternates: ['oak', 'بلوط الفلين'], houseLies: ['الصنوبر', 'الزيتون', 'النخل'] },
  { text: 'أول إنسان مشي على سطح القمر هو ____', answer: 'نيل أرمسترونج', alternates: ['neil armstrong', 'ارمسترونج', 'أرمسترونج', 'نيل ارمسترونغ'], houseLies: ['يوري جاجارين', 'باز ألدرين', 'جون جلين'] },
  { text: 'أكبر صحرا حارة في العالم هي ____', answer: 'الصحراء الكبرى', alternates: ['الصحرا الكبرى', 'sahara', 'الصحراء الافريقية الكبرى'], houseLies: ['صحراء الربع الخالي', 'صحراء جوبي', 'صحراء كالاهاري'] },
  { text: 'ورق البردي اتصنع أول مرة في ____', answer: 'مصر', alternates: ['egypt', 'مصر القديمة'], houseLies: ['العراق', 'اليونان', 'الصين'] },
  { text: 'الحيوان الوحيد من الثدييات اللي يقدر يطير بجد هو ____', answer: 'الخفاش', alternates: ['bat', 'الوطواط'], houseLies: ['السنجاب الطائر', 'الليمور', 'البومة'] },
  { text: 'القمر بيبعد عن الأرض كل سنة حوالي ____ سنتيمتر', answer: '4', alternates: ['اربعة', 'أربعة', 'four', '3.8'], houseLies: ['10', '1', '25'] },
  { text: 'العنصر الكيميائي اللي رمزه Au هو ____', answer: 'الدهب', alternates: ['الذهب', 'gold', 'دهب'], houseLies: ['الفضة', 'الألومنيوم', 'النحاس'] },
  { text: 'العلم بتاع ____ هو العلم الوحيد في العالم اللي مش مستطيل ولا مربع', answer: 'نيبال', alternates: ['nepal'], houseLies: ['بوتان', 'سويسرا', 'قطر'] },
  { text: 'فريق كورة السلة بيلعب جوه الملعب بـ ____ لاعيبة', answer: '5', alternates: ['خمسة', 'خمسه', 'five'], houseLies: ['6', '7', '4'] },
];
