// Help for every Hub screen, in plain English and Hindi. Keep this file in step with the app: when a screen changes, change its entry here and raise `v`
// (the "NEW" badge shows to anyone who has not read that version). Each entry: v, title, intro, flow (boxes, last item may jump to a tab), must (do first), mistakes.
// Text pairs are [English, Hindi]. `go` is a tab key.
export const HELP_LANG_KEY = "hubHelpLang", HELP_SEEN_KEY = "hubHelpSeen";
export const HELP_ORDER = ["general", "myday", "tasks", "daily", "materials", "batches", "qc", "tpo", "tpoview", "courier", "regulatory", "export", "npd", "compliance", "ipr", "compass", "admin"];

export const HELP = {
  general: {
    v: 2, tour: [{ sel: "header .tabs", en: "These are the parts of the Hub. Click one to open it. You only see the parts you are allowed to use.", hi: "ये हब के हिस्से हैं। किसी पर क्लिक करके खोलें। सिर्फ वही हिस्से दिखते हैं जिनकी आपको इजाज़त है।" },{ sel: ".bell", en: "The bell tells you when a task is given to you or something needs you.", hi: "घंटी बताती है कि आपको कोई काम मिला या किसी चीज़ में आपकी ज़रूरत है।" },{ sel: ".user-badge", en: "This is YOU. Your photo and name show who is working. Click it to change your photo or password.", hi: "यह आप हैं। आपकी फोटो और नाम दिखाते हैं कि कौन काम कर रहा है। फोटो या पासवर्ड बदलने के लिए क्लिक करें।" },{ sel: ".help-fab", en: "Press this any time on any screen for help in English or Hindi.", hi: "किसी भी स्क्रीन पर कभी भी इसे दबाएँ — अंग्रेज़ी या हिन्दी में मदद मिलेगी।" }], icon: "🌟", title: ["Start here: how the Hub works", "यहाँ से शुरू करें: हब कैसे काम करता है"],
    intro: ["Velite Hub is one place for the daily work of the group. Every person has their own login, their own photo and sees only the parts they are allowed to use.", "वेलाइट हब ग्रुप के रोज़ के काम की एक जगह है। हर व्यक्ति का अपना लॉगिन और अपनी फोटो होती है, और सिर्फ वही हिस्से दिखते हैं जिनकी इजाज़त है।"],
    flow: [["Log in with your own email", "अपनी ईमेल से लॉगिन करें"], ["Add your photo (👤 your name → My account)", "अपनी फोटो लगाएँ (👤 अपना नाम → My account)"], ["Open My Day to see today's work", "आज का काम देखने के लिए My Day खोलें"], ["Open the tab for your work", "अपने काम का टैब खोलें"], ["Press ❓ Help any time", "कभी भी ❓ Help दबाएँ"]],
    must: [["Never use someone else's login. The photo and name at the top show who is working.", "किसी और का लॉगिन कभी इस्तेमाल न करें। ऊपर फोटो और नाम बताते हैं कि कौन काम कर रहा है।"], ["Fill the boxes marked with a star ★; the app will remind you if something is missing.", "★ वाले खाने ज़रूर भरें; कुछ छूटेगा तो ऐप याद दिलाएगा।"], ["Log out when you leave the computer.", "कंप्यूटर छोड़ते समय लॉगआउट करें।"]],
    mistakes: [["Working in another person's login", "दूसरे व्यक्ति के लॉगिन में काम करना"], ["Leaving a box empty to 'fill later' and forgetting", "बाद में भरने के लिए खाना खाली छोड़कर भूल जाना"]],
  },
  myday: {
    v: 2, tour: [{ sel: ".hello .add-btn", en: "Start a new task for yourself or someone else.", hi: "अपने लिए या किसी और के लिए नया काम शुरू करें।" },{ sel: ".todo-today", en: "Things you may have forgotten. Each row has a button that takes you to fix it.", hi: "जो आप भूल सकते हैं। हर लाइन में एक बटन है जो ठीक करने की जगह खोल देता है।" },{ sel: ".day-main", en: "Your tasks: red = late, amber = today. Click one to open it.", hi: "आपके काम: लाल = देर, पीला = आज। खोलने के लिए क्लिक करें।" }], icon: "🏠", title: ["My Day", "मेरा दिन (My Day)"],
    intro: ["Your own page: what is due today, what is late and what changed since you last looked.", "आपका अपना पन्ना: आज क्या करना है, क्या देर हो गई और आख़िरी बार देखने के बाद क्या बदला।"],
    flow: [["Look at 'Late' first", "पहले 'Late' (देर) देखें"], ["Then 'Due today'", "फिर 'आज का काम'"], ["Click an item to open it", "किसी काम पर क्लिक करके खोलें"], ["Do it and mark it done", "काम करें और Done करें"]],
    must: [["Check My Day every morning and before you go home.", "रोज़ सुबह और घर जाने से पहले My Day देखें।"]],
    mistakes: [["Ignoring red (late) items", "लाल (देर वाले) काम को नज़रअंदाज़ करना"]],
  },
  tasks: {
    v: 2, tour: [{ sel: ".pg-search", en: "Type here to find any task by title, person or department.", hi: "यहाँ लिखकर किसी भी काम को नाम, व्यक्ति या विभाग से खोजें।" },{ sel: ".tk-views", en: "Switch the view: your desk, a list, or a board with columns.", hi: "दिखाने का तरीका बदलें: आपकी डेस्क, लिस्ट, या कॉलम वाला बोर्ड।" }], icon: "✅", title: ["Tasks", "काम (Tasks)"],
    intro: ["Give work to people, follow it up and close it with a note on what was done.", "लोगों को काम दें, उसका पीछा करें और क्या किया गया यह लिखकर बंद करें।"],
    flow: [["＋ New task", "＋ नया काम"], ["Choose who does it and the due date", "किसे करना है और अंतिम तारीख चुनें"], ["Person gets a 🔔 notice", "उस व्यक्ति को 🔔 सूचना मिलती है"], ["Status: Open → In progress → Done", "स्थिति: Open → In progress → Done"], ["Write what was done when closing", "बंद करते समय लिखें क्या किया"]],
    must: [["Every task needs a person and a due date.", "हर काम में व्यक्ति और तारीख ज़रूर हो।"], ["For work that repeats (every week/month) use 'Repeat'.", "बार-बार होने वाले काम के लिए 'Repeat' चुनें।"]],
    mistakes: [["Closing a task without saying what was done", "क्या किया यह लिखे बिना काम बंद करना"], ["Creating a task with no due date", "बिना तारीख का काम बनाना"]],
  },
  daily: {
    v: 3, tour: [{ sel: ".qc-tabs", en: "'My report' is where you write today's note. Owners also see the Team and Format tabs.", hi: "'My report' में आज का नोट लिखें। मालिकों को Team और Format टैब भी दिखते हैं।" },{ sel: ".ipanel", en: "Answer each question briefly and press Save. Write what you really did.", hi: "हर सवाल का छोटा जवाब दें और Save दबाएँ। असल में जो किया वही लिखें।" }], icon: "📝", title: ["Daily Report", "रोज़ की रिपोर्ट (Daily Report)"],
    intro: ["Every person writes a short note at the end of the day. Owners read the team's reports.", "हर व्यक्ति दिन के अंत में छोटा नोट लिखता है। मालिक पूरी टीम की रिपोर्ट पढ़ते हैं।"],
    flow: [["Open 'My report'", "'My report' खोलें"], ["Answer each question briefly", "हर सवाल का छोटा जवाब दें"], ["Press Save", "Save दबाएँ"]],
    must: [["Write it the same day, before you leave. You get a reminder in the 🔔 at 4:30 pm.", "उसी दिन, जाने से पहले लिखें। शाम 4:30 बजे 🔔 में याद दिलाया जाता है।"], ["Write on every working day (Monday to Saturday) to build your 🔥 streak; owners may send you a 👏 thank-you.", "हर कार्य-दिवस (सोमवार–शनिवार) लिखें और 🔥 स्ट्रीक बनाएँ; मालिक आपको 👏 धन्यवाद भेज सकते हैं।"]],
    mistakes: [["Writing 'as usual' — write what you actually did", "'रोज़ जैसा' न लिखें — असल में क्या किया वह लिखें"]],
  },
  materials: {
    v: 2, tour: [{ sel: ".mt-bar .seg", en: "Choose the list: raw material or packing material.", hi: "लिस्ट चुनें: कच्चा माल या पैकिंग माल।" },{ sel: ".mt-bar .tk-views", en: "Switch between a list and a board with columns.", hi: "लिस्ट और कॉलम वाले बोर्ड के बीच बदलें।" },{ sel: ".pg-search", en: "Search a material, supplier or PO number.", hi: "माल, सप्लायर या PO नंबर खोजें।" },{ sel: ".filter-bar", en: "Filters: show only what is pending, ordered or received.", hi: "फ़िल्टर: सिर्फ बाकी, मँगाया हुआ या आया हुआ माल दिखाएँ।" }], icon: "📦", title: ["Materials", "माल की माँग (Materials)"],
    intro: ["Requests for raw and packing material: who needs what, what is ordered and what has arrived.", "कच्चे और पैकिंग माल की माँग: किसे क्या चाहिए, क्या मँगाया और क्या पहुँचा।"],
    flow: [["Make a request", "माँग (request) बनाएँ"], ["Purchase raises the PO", "पर्चेज़ PO बनाता है"], ["Goods arrive", "माल आता है"], ["Mark received", "'Received' करें"]],
    must: [["Pick the item from the Purchase list, do not type a new name.", "आइटम पर्चेज़ की सूची से चुनें, नया नाम न लिखें।"], ["Write the quantity and the date you need it.", "मात्रा और कब तक चाहिए, लिखें।"]],
    mistakes: [["Typing an item name that is not in the Purchase list (it cannot be matched with stock)", "पर्चेज़ की सूची में न होने वाला नाम लिखना (स्टॉक से मेल नहीं खाता)"]],
  },
  batches: {
    v: 2, tour: [{ sel: ".qc-tabs", en: "Batches = the register. Planned = numbers given in advance. Import & check = bring in and verify old data.", hi: "Batches = रजिस्टर। Planned = पहले से दिए गए नंबर। Import & check = पुराना डेटा लाएँ और जाँचें।" },{ sel: ".pg-search", en: "Search by product, batch number or market.", hi: "प्रोडक्ट, बैच नंबर या मार्केट से खोजें।" }], icon: "🏭", title: ["Batch Detail", "बैच की जानकारी (Batch Detail)"],
    intro: ["The register of production batches and their batch numbers. A batch entered here also shows in QC Release.", "प्रोडक्शन बैच और उनके नंबर का रजिस्टर। यहाँ डाला गया बैच QC Release में भी दिखता है।"],
    flow: [["Plan the batch number (Planned)", "बैच नंबर तय करें (Planned)"], ["Enter the batch when made", "बनने पर बैच दर्ज करें"], ["It appears in QC Release", "QC Release में दिखता है"]],
    must: [["Fill firm, product, manufacturing month and batch size.", "फर्म, प्रोडक्ट, बनाने का महीना और बैच साइज़ भरें।"]],
    mistakes: [["Entering the same batch twice", "एक ही बैच दो बार डालना"]],
  },
  qc: {
    v: 2, tour: [{ sel: ".qc-tabs", en: "Today shows what is waiting. Entries is the full register. Insights shows charts.", hi: "Today में रुका हुआ काम दिखता है। Entries पूरा रजिस्टर है। Insights में चार्ट हैं।" },{ sel: ".qc-tabs + *", en: "Start with the oldest item waiting. Press 'Record result' when the result is ready.", hi: "सबसे पुराने रुके हुए आइटम से शुरू करें। रिज़ल्ट आने पर 'Record result' दबाएँ।" }], icon: "🧪", title: ["QC Release", "क्वालिटी रिलीज़ (QC Release)"],
    intro: ["Follow every material through: received → sampled → QC result → Microbiology result → released.", "हर माल का सफ़र: आया → सैंपल लिया → QC रिज़ल्ट → माइक्रो रिज़ल्ट → रिलीज़।"],
    flow: [["Received", "माल आया"], ["Sampled", "सैंपल लिया"], ["QC result", "QC रिज़ल्ट"], ["Microbiology result", "माइक्रो रिज़ल्ट"], ["Released ✅", "रिलीज़ ✅"]],
    must: [["Use 'Today' to see what is waiting for you.", "'Today' में देखें कि आपके पास क्या रुका है।"], ["Record the result the same day it comes.", "रिज़ल्ट आते ही उसी दिन दर्ज करें।"]],
    mistakes: [["Releasing before both results are in", "दोनों रिज़ल्ट आने से पहले रिलीज़ करना"]],
  },
  tpo: {
    v: 6, tour: [{ sel: ".nx-side", en: "The menu of Third-Party Orders: dashboard, orders, parties, products, reports.", hi: "थर्ड-पार्टी ऑर्डर का मेन्यू: डैशबोर्ड, ऑर्डर, पार्टियाँ, प्रोडक्ट, रिपोर्ट।" },{ sel: ".nx-new", en: "Start a new order here. Pick the party first; you can add more than one product.", hi: "नया ऑर्डर यहाँ से शुरू करें। पहले पार्टी चुनें; एक से ज़्यादा प्रोडक्ट जोड़ सकते हैं।" },{ sel: ".nx-bar", en: "Filters: narrow the list by type, category or brand.", hi: "फ़िल्टर: टाइप, कैटेगरी या ब्रांड से लिस्ट छोटी करें।" },{ sel: ".tp-orders-tbl", en: "Every order is a row. Click a row to open it, see what is missing, and change it.", hi: "हर ऑर्डर एक लाइन है। खोलने के लिए क्लिक करें, देखें क्या बाकी है, और बदलें।" }], icon: "🤝", title: ["Third-Party Orders", "थर्ड-पार्टी ऑर्डर"],
    intro: ["Orders of third-party parties, from the first order to dispatch, with approvals, packing and raw material checks.", "थर्ड-पार्टी पार्टियों के ऑर्डर: पहले ऑर्डर से डिस्पैच तक, अप्रूवल, पैकिंग और कच्चे माल की जाँच के साथ।"],
    flow: [["Party (Masters)", "पार्टी (Masters)"], ["Product + Approval no.", "प्रोडक्ट + अप्रूवल नंबर"], ["＋ New order", "＋ नया ऑर्डर"], ["Material readiness: packing & raw material", "मटेरियल रेडीनेस: पैकिंग और कच्चा माल"], ["Production", "प्रोडक्शन"], ["Dispatch & close", "डिस्पैच और बंद करें"]],
    must: [["An order going in parts: under Dispatch, each consignment has its own invoice, builty, Email and WhatsApp buttons. It shows Sent or Not sent yet. Entered twice by mistake? Press Remove… and type the reason.", "ऑर्डर हिस्सों में जा रहा हो तो: Dispatch में हर कन्साइनमेंट के अपने इनवॉइस, बिल्टी, Email और WhatsApp बटन हैं। Sent या Not sent yet लिखा दिखता है। गलती से दो बार डल गया हो तो Remove… दबाकर कारण लिखें।"], ["To answer a party on WhatsApp, open Party replies, type and press Send reply. WhatsApp allows this for 24 hours after the party's last message; later, use Open in my WhatsApp or call.", "पार्टी को WhatsApp पर जवाब देने के लिए Party replies खोलें, लिखें और Send reply दबाएँ। पार्टी के आख़िरी मैसेज के 24 घंटे तक ही WhatsApp इसकी अनुमति देता है; उसके बाद Open in my WhatsApp दबाएँ या फ़ोन करें।"], ["To see an invoice or bilty already sent to a party, open Sent documents and search the party, invoice no. or LR no. Closed orders are there too.", "पार्टी को भेजा गया इनवॉइस या बिल्टी देखने के लिए Sent documents खोलें और पार्टी, इनवॉइस नंबर या LR नंबर से खोजें। बंद ऑर्डर भी वहीं मिलेंगे।"], ["After saving the dispatch details, open the order and press Send to party. Check the preview, then Send. The email is logged on the order.", "डिस्पैच की जानकारी सेव करने के बाद ऑर्डर खोलें और Send to party दबाएँ। प्रिव्यू देखकर Send करें। ईमेल ऑर्डर पर दर्ज हो जाती है।"], ["When the batch is made, set the batch status to Production Done. The order moves to Awaiting dispatch and leaves the raw material and packing calculations.", "बैच बन जाए तो बैच स्टेटस Production Done करें। ऑर्डर Awaiting dispatch में चला जाएगा और रॉ मटीरियल/पैकिंग हिसाब से हट जाएगा।"], ["Open the order in Awaiting dispatch, enter the dispatch details, then close it.", "Awaiting dispatch में ऑर्डर खोलें, डिस्पैच की जानकारी भरें, फिर क्लोज करें।"], ["Create the party and its products in Masters before the first order.", "पहले ऑर्डर से पहले Masters में पार्टी और उसके प्रोडक्ट बनाएँ।"], ["Add the approval number of each product.", "हर प्रोडक्ट का अप्रूवल नंबर डालें।"], ["Link each packing line to the Purchase item (green = ready).", "हर पैकिंग लाइन को पर्चेज़ आइटम से जोड़ें (हरा = तैयार)।"], ["One order can hold many products: use 'More products on this order'.", "एक ऑर्डर में कई प्रोडक्ट हो सकते हैं: 'More products on this order' इस्तेमाल करें।"]],
    mistakes: [["Creating a second copy of an existing party (pick it from the list)", "पुरानी पार्टी की दूसरी कॉपी बनाना (सूची से चुनें)"], ["Dispatching without closing the order", "ऑर्डर बंद किए बिना डिस्पैच मान लेना"]],
  },
  courier: {
    v: 2, icon: "📮", title: ["Courier", "कूरियर"], tour: [{ sel: ".cr .fx-bar .btn-primary", en: "Sending a sample, tube or paper? Start here.", hi: "सैंपल, ट्यूब या कागज़ भेजना है? यहाँ से शुरू करें।" }, { sel: ".cr .fx-tabs", en: "To send = today's work. Not delivered yet = parcels to follow up. All couriers = find and track. Address book = saved addresses.", hi: "To send = आज का काम। Not delivered yet = जिन पार्सल का पता करना है। All couriers = खोजें और ट्रैक करें। Address book = सेव किए पते।" }],
    intro: ["Every courier is entered once: label, docket no., weight and tracking are all here.", "हर कूरियर एक ही बार भरें: लेबल, डॉकेट नंबर, वज़न और ट्रैकिंग सब यहीं है।"],
    flow: [["＋ Send something: choose the party, write what is inside", "＋ Send something: पार्टी चुनें, अंदर क्या है लिखें"], ["Tick and print the labels", "टिक करें और लेबल प्रिंट करें"], ["Type or scan the docket no. and the weight, press Sent", "डॉकेट नंबर और वज़न भरें, Sent दबाएँ"], ["Print the Handover list and take the pickup person's signature", "Handover list प्रिंट करें और पिकअप वाले के साइन लें"], ["Under Not delivered yet: press Track, then Delivered or Came back", "Not delivered yet में: Track दबाएँ, फिर Delivered या Came back दबाएँ"]],
    must: [["Always type the weight. The courier company's bill will be checked with it.", "वज़न ज़रूर भरें। कूरियर कंपनी का बिल इसी से जाँचा जाएगा।"], ["Goods of clients come by themselves when a courier company is chosen in Dispatch under How to send. Type their docket no. in Dispatch and the weight here. Goods of franchisees come from the Console.", "क्लाइंट का माल अपने आप आता है जब Dispatch में How to send में कूरियर कंपनी चुनी जाए। डॉकेट नंबर Dispatch में और वज़न यहाँ भरें। फ्रेंचाइज़ी का माल Console से आता है।"]],
    mistakes: [["Entering goods with a bill again here", "बिल वाला माल यहाँ दोबारा भरना"], ["Typing grams as kg (440 gram is 0.440 kg)", "ग्राम को kg में लिख देना (440 ग्राम = 0.440 kg)"]],
  },
  tpoview: {
    v: 2, tour: [{ sel: ".nx-side", en: "Choose what to look at: Raw material needed, or Packing Materials. You can only view, not change.", hi: "क्या देखना है चुनें: Raw material needed या Packing Materials। आप सिर्फ देख सकते हैं, बदल नहीं सकते।" }], icon: "📋", title: ["Material planning (view only)", "मटेरियल प्लानिंग (सिर्फ देखने के लिए)"],
    intro: ["A read-only view of packing material stock and the open orders that need it. You cannot change anything here.", "पैकिंग माल का स्टॉक और उसे चाहने वाले खुले ऑर्डर, सिर्फ देखने के लिए। यहाँ कुछ बदला नहीं जा सकता।"],
    flow: [["Open 'Packing Materials'", "'Packing Materials' खोलें"], ["Search the item", "आइटम खोजें"], ["See stock and which orders need it", "स्टॉक और किन ऑर्डर को चाहिए, देखें"]],
    must: [["Rates and costs are not shown to view-only logins.", "सिर्फ-देखने वाले लॉगिन को रेट और कीमत नहीं दिखती।"]], mistakes: [],
  },
  regulatory: {
    v: 2, tour: [{ sel: ".qc-tabs", en: "Overview, Ingredients, Products & formulas, MSDS (and Settings for owners).", hi: "Overview, Ingredients, Products & formulas, MSDS (और मालिकों के लिए Settings)।" },{ sel: ".rg-search", en: "Search the list on this tab.", hi: "इस टैब की लिस्ट में खोजें।" }], icon: "📋", title: ["Regulatory", "रेगुलेटरी"],
    intro: ["Ingredient library from supplier MSDS, product formulas and the MSDS maker.", "सप्लायर MSDS से इंग्रीडिएंट लाइब्रेरी, प्रोडक्ट फ़ॉर्मूले और MSDS बनाने का टूल।"],
    flow: [["Add ingredients with their MSDS data", "MSDS की जानकारी के साथ इंग्रीडिएंट जोड़ें"], ["Build the product formula", "प्रोडक्ट फ़ॉर्मूला बनाएँ"], ["Make the MSDS", "MSDS बनाएँ"]],
    must: [["Check the percentages add up to 100 before making an MSDS.", "MSDS बनाने से पहले प्रतिशत का जोड़ 100 होना जाँचें।"]],
    mistakes: [["Making an MSDS from an unfinished formula", "अधूरे फ़ॉर्मूले से MSDS बनाना"]],
  },
  export: {
    v: 2, tour: [{ sel: ".qc-tabs", en: "Shipments, Payments, and the masters: products, parties, firms and document sets.", hi: "Shipments, Payments, और मास्टर: प्रोडक्ट, पार्टियाँ, फर्म और डॉक्यूमेंट सेट।" },{ sel: ".qc-tabs + *", en: "Follow 'What to complete' to fill the missing details first.", hi: "पहले 'What to complete' के हिसाब से बची हुई जानकारी भरें।" }], icon: "🚢", title: ["Export", "एक्सपोर्ट"],
    intro: ["Masters (firms, buyers, products, document sets), shipments, papers and payments for exports.", "एक्सपोर्ट के मास्टर (फर्म, खरीदार, प्रोडक्ट, डॉक्यूमेंट सेट), शिपमेंट, कागज़ात और पेमेंट।"],
    flow: [["Masters: firm, buyer, products", "मास्टर: फर्म, खरीदार, प्रोडक्ट"], ["New shipment", "नई शिपमेंट"], ["Prepare the papers", "कागज़ात तैयार करें"], ["Track payment", "पेमेंट देखें"]],
    must: [["Complete the buyer and product masters before the first shipment.", "पहली शिपमेंट से पहले खरीदार और प्रोडक्ट के मास्टर पूरे करें।"], ["Keep an eye on 'Payments (overdue)'.", "'Payments (overdue)' पर नज़र रखें।"]],
    mistakes: [["Typing buyer details again in each shipment (use the master)", "हर शिपमेंट में खरीदार की जानकारी दोबारा लिखना (मास्टर से चुनें)"]],
  },
  npd: {
    v: 2, tour: [{ sel: ".nx-side", en: "The NPD menu: Dashboard, Projects, Masters and Reports.", hi: "NPD का मेन्यू: Dashboard, Projects, Masters और Reports।" }, { sel: ".nx-new", en: "Start a new product project here.", hi: "नया प्रोडक्ट प्रोजेक्ट यहाँ से शुरू करें।" }, { sel: ".nx-bar .rg-search", en: "Find a project by product, client, brand or code.", hi: "प्रोडक्ट, क्लाइंट, ब्रांड या कोड से प्रोजेक्ट खोजें।" },{ sel: ".nx-bar .tk-views", en: "Filter: all, third-party, internal, stuck over 30 days, or closed.", hi: "फ़िल्टर: सभी, थर्ड-पार्टी, इंटरनल, 30 दिन से अटके, या बंद।" },{ sel: ".nx-bar .tk-views:last-child", en: "Board shows the eight stages as columns. List shows one line per project.", hi: "Board में आठ चरण कॉलम की तरह दिखते हैं। List में हर प्रोजेक्ट एक लाइन में।" }], icon: "🧪", title: ["NPD (new products)", "NPD (नए प्रोडक्ट)"],
    intro: ["Every new-product project, moving through eight stages from idea to launch.", "हर नए प्रोडक्ट का प्रोजेक्ट, आइडिया से लॉन्च तक आठ चरणों में।"],
    flow: [["New project", "नया प्रोजेक्ट"], ["Formula work and trials", "फ़ॉर्मूला और ट्रायल"], ["Move the card to the next stage", "कार्ड अगले चरण में ले जाएँ"], ["Launch / close", "लॉन्च / बंद"]],
    must: [["Keep notes on every trial.", "हर ट्रायल का नोट रखें।"]], mistakes: [["Leaving a project idle for weeks ('Stuck over 30 days' shows it)", "प्रोजेक्ट को हफ्तों बिना काम छोड़ना ('Stuck over 30 days' में दिखेगा)"]],
  },
  compliance: {
    v: 2, tour: [{ sel: ".cmp-tabs", en: "Dashboard, Checklists, Due list, Calendar, Licences, Library and more. Start with 'Due list'.", hi: "Dashboard, Checklists, Due list, Calendar, Licences, Library और भी। 'Due list' से शुरू करें।" }], icon: "🛡️", title: ["Compliance", "कम्प्लायंस"],
    intro: ["Every legal and licence duty of every firm, with due dates and proof.", "हर फर्म के कानूनी और लाइसेंस के काम, तारीख और सबूत के साथ।"],
    flow: [["See 'Due list'", "'Due list' देखें"], ["Open the item", "आइटम खोलें"], ["Do the work, attach proof", "काम करें, सबूत लगाएँ"], ["Maker marks done, checker confirms", "मेकर Done करता है, चेकर पुष्टि करता है"]],
    must: [["Always attach proof (receipt / acknowledgement).", "हमेशा सबूत (रसीद / पावती) लगाएँ।"], ["Licences: enter the next due date.", "लाइसेंस: अगली तारीख भरें।"]],
    mistakes: [["Marking done with no proof", "बिना सबूत Done करना"]],
  },
  ipr: {
    v: 2, tour: [{ sel: ".ipr-actions", en: "Download a PDF or Excel report. Owners can add a new trademark here.", hi: "PDF या Excel रिपोर्ट डाउनलोड करें। मालिक यहाँ नया ट्रेडमार्क जोड़ सकते हैं।" },{ sel: ".ipr-nav", en: "Dashboard, Register, Products, Actions & deadlines, Documents, Notifications, Reports.", hi: "Dashboard, Register, Products, Actions & deadlines, Documents, Notifications, Reports।" }], icon: "⚖️", title: ["Trademarks", "ट्रेडमार्क"],
    intro: ["Register of trademarks, deadlines, documents and third-party brands.", "ट्रेडमार्क का रजिस्टर, अंतिम तारीखें, दस्तावेज़ और थर्ड-पार्टी ब्रांड।"],
    flow: [["Add the mark in the Register", "रजिस्टर में मार्क जोड़ें"], ["Add the actions and deadlines", "काम और अंतिम तारीखें जोड़ें"], ["Upload proof documents", "सबूत के दस्तावेज़ अपलोड करें"]],
    must: [["Enter every deadline so reminders can reach you.", "हर तारीख भरें ताकि याद दिलाया जा सके।"]], mistakes: [["Missing the opposition / renewal dates", "विरोध / रिन्यूअल की तारीख चूक जाना"]],
  },
  compass: {
    v: 2, tour: [{ sel: ".mt-bar .seg", en: "Company goals, or your own private personal goals.", hi: "कंपनी के लक्ष्य, या आपके अपने निजी लक्ष्य।" },{ sel: ".mt-bar select", en: "Choose the firm and the financial year.", hi: "फर्म और वित्तीय वर्ष चुनें।" }], icon: "🧭", title: ["Business Compass (owners)", "बिज़नेस कम्पास (मालिकों के लिए)"],
    intro: ["Goals of the group, their milestones and how far each has progressed.", "ग्रुप के लक्ष्य, उनके पड़ाव और अब तक की प्रगति।"],
    flow: [["Add a goal", "लक्ष्य जोड़ें"], ["Split into milestones and tasks", "पड़ाव और काम में बाँटें"], ["Watch 'behind plan'", "'behind plan' देखें"]],
    must: [["Choose how progress is measured (steps, a number, or by hand).", "प्रगति कैसे नापनी है चुनें (स्टेप, नंबर, या हाथ से)।"]], mistakes: [],
  },
  admin: {
    v: 2, tour: [{ sel: ".section-head .seg", en: "Users: approve people and set what they can open. Recycle bin: bring back deleted items. Activity log: who did what.", hi: "Users: लोगों को मंज़ूर करें और तय करें कि क्या खुले। Recycle bin: हटाई चीज़ें वापस लाएँ। Activity log: किसने क्या किया।" }], icon: "⚙️", title: ["Admin (owners)", "एडमिन (मालिकों के लिए)"],
    intro: ["Approve new users, decide which parts each person can open, and read the activity log.", "नए यूज़र मंज़ूर करें, तय करें कि किसे कौन से हिस्से खुलें, और एक्टिविटी लॉग पढ़ें।"],
    flow: [["New person signs up", "नया व्यक्ति साइन-अप करता है"], ["Owner approves in Users", "मालिक Users में मंज़ूर करता है"], ["Tick the parts the person may use", "जो हिस्से चाहिए उन पर टिक करें"]],
    must: [["Give each person only what their work needs.", "हर व्यक्ति को सिर्फ उतना दें जितना काम के लिए चाहिए।"]], mistakes: [["Giving owner role to everyone", "सबको ओनर बना देना"]],
  },
};
