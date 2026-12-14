مرساة طالب — Student Platform

## المشروع
تطبيق ويب تعليمي يعمل على GitHub Pages، مع Firebase Authentication وRealtime Database، وخدمات خلفية اختيارية للذكاء الاصطناعي والوسائط وغرف التعاون.

الموقع:
https://ben7830aoks-a11y.github.io/mirsat-talib/

المستودع:
https://github.com/ben7830aoks-a11y/mirsat-talib

## التطوير والتحقق
يتطلب Node.js حديثًا.

```bash
npm install
npm run build
npm test
```

- `npm run build` يفحص صياغة ملفات JavaScript ومراجع الأصول المحلية وmanifest.
- `npm test` يشغّل اختبارات الأدوات والتدقيق الأمني وخادم HTTP/WebSocket.
- يجرّب GitHub Actions البناء والاختبارات عند كل تحديث على `main`.

## النشر
- ملفات الواجهة تُنشر عبر GitHub Pages من إعدادات المستودع / Actions.
- ملف `database.rules.json` هو النسخة المصدرية لقواعد Realtime Database. راجعها واطابقها مع وظائف التطبيق قبل نشرها يدويًا في Firebase Console. نجاح CI لا يعني أن القواعد نُشرت أو اختُبرت على قاعدة Firebase الحية.
- `ai-proxy.js` مرجع Cloudflare Worker؛ يحتاج نشرًا مستقلًا وإضافة الأسرار والإعدادات المطلوبة في بيئة Worker. لا تضع مفاتيح مزود الذكاء الاصطناعي في ملفات الواجهة.
- `server.js` خادم Express للميزات الخلفية؛ يحتاج استضافة Node.js وإعداد Firebase Admin credentials والأسرار المناسبة. خدمة Battle تحسب النقاط وتعيد ضبط المباريات عبر Admin SDK؛ بعد نشر الخادم، تحقق من `https://amine-student-platform.onrender.com/api/images/health` وأن `capabilities.battleScoring` تساوي `true`. إذا كانت `false`، اضبط `FIREBASE_SERVICE_ACCOUNT_JSON` أو `GOOGLE_APPLICATION_CREDENTIALS` في إعدادات الاستضافة فقط. GitHub Pages وحده لا يشغّل هذا الخادم.
- `.env.example` يوضح متغيرات إعداد الخادم. انسخه إلى `.env` على منصة الاستضافة فقط، ولا ترفع ملف `.env` الحقيقي أو مفاتيح Gemini/NVIDIA أو حساب Firebase Service Account إلى GitHub أو ملفات الواجهة.
- واجهة رفع الوسائط تستخدم عنوان backend قابلًا للتهيئة، مع fallback مضبوط في `image-upload.js`. تحقق من أن الخادم المستخدم منشور ومحدّث قبل اختبار رفع الملفات.

## قبل إعلان الجاهزية
1. تأكد من نجاح آخر Node.js CI وPages workflow.
2. راجع إعدادات Firebase Authentication ومزوّد تسجيل الدخول والبريد الإلكتروني.
3. انشر قواعد Firebase بنفسك بعد مراجعتها واختبر تسجيل الدخول، التسجيل، الملف الشخصي، المحادثات، الاختبارات وميزات المعلم بحسابات مختلفة.
4. تحقق من نشر Worker وخادم الوسائط وإعداد CORS والأسرار إذا كانت هذه الميزات مفعّلة.
5. افتح الموقع على هاتف ومتصفح سطح المكتب، ثم حدّثه تحديثًا كاملًا لتجاوز cache قديم.

**تنبيه:** اجتياز الاختبارات الآلية لا يثبت جاهزية الخدمات الخارجية أو إعدادات Firebase الإنتاجية؛ يلزم اختبار قبول فعلي بعد النشر.


## تخزين الصور والفيديو على خادم الإنتاج
- الخادم يحفظ الوسائط على القرص المحلي، وليس في Firebase Storage تلقائيًا.
- إذا لم تضبط `IMAGE_STORE_DIR` و`VIDEO_STORE_DIR`، يستخدم الخادم مجلدات نظام مؤقتة. هذه الملفات قد تُحذف عند إعادة تشغيل الخدمة أو إعادة نشرها؛ لا تعتبر هذا الإعداد تخزينًا دائمًا.
- على Render، أضف Persistent Disk إلى خدمة Node.js أولًا، ثم اضبط المتغيرين إلى مجلدين داخل **Mount Path الفعلي الذي اخترته**، مثل `/var/data/mirsat/images` و`/var/data/mirsat/videos` فقط إذا كان Mount Path هو `/var/data`.
- لا تضع المسارات على القرص المؤقت، ولا تنشئ مجلدًا خارج Mount Path وتتوقع بقاءه. تأكد من صلاحية الكتابة، ثم أعد تشغيل الخدمة واختبر رفع صورة وفيديو وقراءتهما بعد إعادة التشغيل.
- إذا كانت الخدمة تعمل على أكثر من نسخة (instances)، فالقرص المحلي لا يُشارك تلقائيًا بينها؛ استخدم تخزين كائنات مشتركًا مثل Firebase Storage/Google Cloud Storage بدلًا منه.
- عند تشغيل `NODE_ENV=production` دون ضبط أحد المتغيرين، سيطبع الخادم تحذيرًا واضحًا عند الإقلاع. هذا التحذير لا يوقف الخادم ولا ينقل الملفات الموجودة.

