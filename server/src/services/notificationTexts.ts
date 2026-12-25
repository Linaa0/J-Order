import type { NotificationEvent, ProblemCategory } from '@jgo/shared';

/**
 * Message wording in Kinyarwanda, French and Kiswahili. The English wording
 * (and any template an administrator edits) lives in notifications.ts.
 * Placeholders in {{double braces}} are filled with the order's details.
 */
export type MessageLang = 'rw' | 'fr' | 'sw';
type Texts = Record<NotificationEvent, { title: string; body: string }>;

export const TRANSLATED_TEMPLATES: Record<MessageLang, Texts> = {
  rw: {
    ORDER_RECEIVED: { title: 'Twakiriye itumiza {{orderNumber}}', body: 'Murakoze! Twakiriye itumiza ryanyu {{orderNumber}} rya {{total}}. Abashinzwe ubucuruzi bararisuzuma vuba.' },
    ORDER_ACCEPTED: { title: 'Itumiza {{orderNumber}} ryemewe', body: 'Abashinzwe ubucuruzi bemeye itumiza ryanyu {{orderNumber}}. Amafaranga asigaye kwishyurwa: {{outstanding}}. Gaze yanyu izava mu bubiko nibamara kwemeza ubwishyu.' },
    ORDER_CANCELLED: { title: 'Itumiza {{orderNumber}} ryahagaritswe', body: 'Itumiza {{orderNumber}} ryahagaritswe. Impamvu: {{reason}}' },
    PAYMENT_CONFIRMED: { title: 'Ubwishyu bwemejwe', body: 'Twemeje ubwishyu bwanyu bwa {{amount}} ku itumiza {{orderNumber}}. Asigaye: {{outstanding}}.' },
    PAYMENT_FAILED: { title: 'Ubwishyu ntibwemejwe', body: 'Ubwishyu {{paymentReference}} ku itumiza {{orderNumber}} ntibwashoboye kwemezwa. Impamvu: {{reason}}' },
    ORDER_READY: { title: 'Ubwishyu bw\'itumiza {{orderNumber}} bwemejwe', body: 'Ubwishyu bwanyu bwemejwe. Itumiza {{orderNumber}} riri mu bubiko bwacu, rizahabwa umushoferi vuba.' },
    ORDER_ON_THE_WAY: { title: 'Gaze yanyu iri mu nzira', body: 'Itumiza {{orderNumber}} rizanwe na {{driverName}} ({{driverPhone}}). Nirihagera, mwemeze ko mwaryakiriye cyangwa mutubwire niba hari ikibazo.' },
    ORDER_DELIVERED: { title: 'Itumiza {{orderNumber}} ryakiriwe', body: 'Itumiza {{orderNumber}} ryanditswe ko ryakiriwe. Murakoze guhitamo Jibu Gas One!' },
    PROBLEM_RESOLVED: { title: 'Ikibazo cy\'itumiza {{orderNumber}} cyakemutse', body: 'Abashinzwe ubucuruzi bafunze ikibazo mwatanze ku itumiza {{orderNumber}}: {{resolution}}' },
    ORDER_REDELIVERY: { title: 'Tuzongera tuzane itumiza {{orderNumber}}', body: 'Ku kibazo mwatanze: {{resolution}}. Itumiza ryanyu ryasubijwe mu bubiko bwacu kandi rizongera koherezwa.' },
    STAFF_NEW_ORDER: { title: 'Itumiza rishya {{orderNumber}}', body: '{{customerName}} yatumije ibya {{total}} ({{weight}}). Ryemere kandi uhitemo uburyo bwo kurigeza ku mukiriya.' },
    STAFF_PAYMENT_TO_CHECK: { title: 'Ubwishyu bwo kugenzura: {{orderNumber}}', body: 'Itumiza {{orderNumber}} rirategereje ko ubwishyu bwemezwa: {{total}}.' },
    STAFF_READY_FOR_HANDOVER: { title: 'Urugendo {{orderNumber}} rwiteguye', body: 'Amatumiza yose ari ku rugendo {{orderNumber}} ({{weight}}, {{way}}) yarishyuwe. Andika umushoferi maze urumuhe.' },
    STAFF_ORDER_TO_PLAN: { title: 'Shyira {{orderNumber}} ku rugendo', body: 'Itumiza {{orderNumber}} ({{weight}}, {{way}}) rigomba kongera gushyirwa ku rugendo.' },
    STAFF_PROBLEM_REPORTED: { title: 'Ikibazo cyatanzwe: {{orderNumber}}', body: '{{customerName}} yatanze ikibazo "{{category}}": {{description}}' },
    STAFF_LOW_STOCK: { title: 'Ibisigaye ni bike: {{productName}}', body: 'Ibisigaye mu bubiko bya {{productName}} ni {{available}} (urugero ntarengwa ni {{threshold}}).' },
  },
  fr: {
    ORDER_RECEIVED: { title: 'Commande {{orderNumber}} reçue', body: 'Merci ! Nous avons bien reçu votre commande {{orderNumber}} de {{total}}. Notre équipe commerciale va la vérifier rapidement.' },
    ORDER_ACCEPTED: { title: 'Commande {{orderNumber}} acceptée', body: 'Notre équipe commerciale a accepté votre commande {{orderNumber}}. Reste à payer : {{outstanding}}. Votre gaz quitte le magasin dès que le paiement est confirmé.' },
    ORDER_CANCELLED: { title: 'Commande {{orderNumber}} annulée', body: 'La commande {{orderNumber}} a été annulée. Motif : {{reason}}' },
    PAYMENT_CONFIRMED: { title: 'Paiement confirmé', body: 'Nous avons confirmé votre paiement de {{amount}} pour la commande {{orderNumber}}. Solde : {{outstanding}}.' },
    PAYMENT_FAILED: { title: 'Paiement non confirmé', body: 'Le paiement {{paymentReference}} pour la commande {{orderNumber}} n\'a pas pu être confirmé. Motif : {{reason}}' },
    ORDER_READY: { title: 'Paiement confirmé pour {{orderNumber}}', body: 'Votre paiement est confirmé. La commande {{orderNumber}} est dans notre magasin et sera bientôt remise à un chauffeur.' },
    ORDER_ON_THE_WAY: { title: 'Votre gaz est en route', body: 'La commande {{orderNumber}} est en route avec {{driverName}} ({{driverPhone}}). À son arrivée, confirmez la réception ou signalez-nous un problème.' },
    ORDER_DELIVERED: { title: 'Commande {{orderNumber}} reçue', body: 'La commande {{orderNumber}} est marquée comme reçue. Merci d\'avoir choisi Jibu Gas One !' },
    PROBLEM_RESOLVED: { title: 'Votre problème avec {{orderNumber}} est résolu', body: 'Notre équipe commerciale a clôturé le problème signalé sur la commande {{orderNumber}} : {{resolution}}' },
    ORDER_REDELIVERY: { title: 'Nous livrerons à nouveau {{orderNumber}}', body: 'Concernant le problème signalé : {{resolution}}. Votre commande est de retour dans notre magasin et sera renvoyée.' },
    STAFF_NEW_ORDER: { title: 'Nouvelle commande {{orderNumber}}', body: '{{customerName}} a passé une commande de {{total}} ({{weight}}). Acceptez-la et choisissez le mode de livraison.' },
    STAFF_PAYMENT_TO_CHECK: { title: 'Paiement à vérifier : {{orderNumber}}', body: 'La commande {{orderNumber}} attend la confirmation du paiement : {{total}}.' },
    STAFF_READY_FOR_HANDOVER: { title: 'La tournée {{orderNumber}} est prête', body: 'Toutes les commandes de la tournée {{orderNumber}} ({{weight}}, {{way}}) sont payées. Enregistrez le chauffeur et remettez-la-lui.' },
    STAFF_ORDER_TO_PLAN: { title: 'Placez {{orderNumber}} sur une tournée', body: 'La commande {{orderNumber}} ({{weight}}, {{way}}) doit être replacée sur une tournée.' },
    STAFF_PROBLEM_REPORTED: { title: 'Problème signalé : {{orderNumber}}', body: '{{customerName}} a signalé « {{category}} » : {{description}}' },
    STAFF_LOW_STOCK: { title: 'Stock faible : {{productName}}', body: 'Le stock disponible de {{productName}} est de {{available}} (seuil : {{threshold}}).' },
  },
  sw: {
    ORDER_RECEIVED: { title: 'Oda {{orderNumber}} imepokelewa', body: 'Asante! Tumepokea oda yako {{orderNumber}} ya {{total}}. Timu yetu ya mauzo itaikagua hivi karibuni.' },
    ORDER_ACCEPTED: { title: 'Oda {{orderNumber}} imekubaliwa', body: 'Timu yetu ya mauzo imekubali oda yako {{orderNumber}}. Kiasi kilichobaki kulipwa: {{outstanding}}. Gesi yako itatoka ghalani malipo yakishathibitishwa.' },
    ORDER_CANCELLED: { title: 'Oda {{orderNumber}} imeghairiwa', body: 'Oda {{orderNumber}} imeghairiwa. Sababu: {{reason}}' },
    PAYMENT_CONFIRMED: { title: 'Malipo yamethibitishwa', body: 'Tumethibitisha malipo yako ya {{amount}} kwa oda {{orderNumber}}. Salio: {{outstanding}}.' },
    PAYMENT_FAILED: { title: 'Malipo hayakuthibitishwa', body: 'Malipo {{paymentReference}} ya oda {{orderNumber}} hayakuweza kuthibitishwa. Sababu: {{reason}}' },
    ORDER_READY: { title: 'Malipo ya {{orderNumber}} yamethibitishwa', body: 'Malipo yako yamethibitishwa. Oda {{orderNumber}} iko ghalani kwetu na itakabidhiwa kwa dereva hivi karibuni.' },
    ORDER_ON_THE_WAY: { title: 'Gesi yako iko njiani', body: 'Oda {{orderNumber}} iko njiani pamoja na {{driverName}} ({{driverPhone}}). Ikifika, thibitisha kwamba umeipokea au tuambie kama kuna tatizo.' },
    ORDER_DELIVERED: { title: 'Oda {{orderNumber}} imepokelewa', body: 'Oda {{orderNumber}} imewekwa alama kuwa imepokelewa. Asante kwa kuchagua Jibu Gas One!' },
    PROBLEM_RESOLVED: { title: 'Tatizo lako la {{orderNumber}} limetatuliwa', body: 'Timu yetu ya mauzo imefunga tatizo ulilotuma kuhusu oda {{orderNumber}}: {{resolution}}' },
    ORDER_REDELIVERY: { title: 'Tutaleta tena oda {{orderNumber}}', body: 'Kuhusu tatizo ulilotuma: {{resolution}}. Oda yako imerudi ghalani kwetu na itatumwa tena.' },
    STAFF_NEW_ORDER: { title: 'Oda mpya {{orderNumber}}', body: '{{customerName}} ameweka oda ya {{total}} ({{weight}}). Ikubali na uchague njia ya kuifikisha.' },
    STAFF_PAYMENT_TO_CHECK: { title: 'Malipo ya kukagua: {{orderNumber}}', body: 'Oda {{orderNumber}} inasubiri uthibitisho wa malipo: {{total}}.' },
    STAFF_READY_FOR_HANDOVER: { title: 'Safari {{orderNumber}} iko tayari', body: 'Oda zote za safari {{orderNumber}} ({{weight}}, {{way}}) zimelipwa. Andika dereva kisha umkabidhi.' },
    STAFF_ORDER_TO_PLAN: { title: 'Weka {{orderNumber}} kwenye safari', body: 'Oda {{orderNumber}} ({{weight}}, {{way}}) inahitaji kupangwa tena kwenye safari.' },
    STAFF_PROBLEM_REPORTED: { title: 'Tatizo limeripotiwa: {{orderNumber}}', body: '{{customerName}} ameripoti "{{category}}": {{description}}' },
    STAFF_LOW_STOCK: { title: 'Bidhaa zinapungua: {{productName}}', body: 'Bidhaa zilizopo za {{productName}} ni {{available}} (kiwango cha tahadhari: {{threshold}}).' },
  },
};

/** Same wording as the problem choices customers see in the app. */
export const PROBLEM_CATEGORY_TEXTS: Record<MessageLang, Record<ProblemCategory, string>> = {
  rw: { NOT_RECEIVED: 'Sinayakiriye', WRONG_ITEMS: 'Amacupa atari yo cyangwa umubare utari wo', DAMAGED_OR_LEAKING: 'Icupa ryangiritse cyangwa rimeneka', LATE: 'Byatinze cyane', OTHER: 'Ikindi kibazo' },
  fr: { NOT_RECEIVED: 'Je ne l\'ai pas reçue', WRONG_ITEMS: 'Mauvaises bouteilles ou mauvaise quantité', DAMAGED_OR_LEAKING: 'Bouteille endommagée ou qui fuit', LATE: 'La livraison est très en retard', OTHER: 'Autre chose' },
  sw: { NOT_RECEIVED: 'Sijaipokea', WRONG_ITEMS: 'Mitungi isiyo sahihi au idadi isiyo sahihi', DAMAGED_OR_LEAKING: 'Mtungi ulioharibika au unaovuja', LATE: 'Usafirishaji umechelewa sana', OTHER: 'Jambo lingine' },
};
