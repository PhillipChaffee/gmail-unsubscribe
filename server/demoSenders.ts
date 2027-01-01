/**
 * How a demo sender unsubscribes:
 * - ok, fail and redirect are one-click senders whose fake endpoint answers 200, 500 or 302.
 * - fail-mailto falls back to email. fail-manual has no mailto, so it ends as manual.
 * - mailto is email only. http has only an http link, so it is manual.
 * - dkim-fail has one-click headers that fail the DKIM gate, so it is demoted to email.
 */
export type Kind =
  | "ok"
  | "fail-mailto"
  | "fail-manual"
  | "redirect"
  | "mailto"
  | "http"
  | "dkim-fail";

interface DemoSender {
  from: string;
  count: number;
  /** Days since the newest message; older ones spread evenly back to day 29. */
  newest: number;
  subjects: readonly [string, ...string[]];
  /** Another name that sends from the same address, on every other email. */
  alsoAs?: string;
}

const ONE_CLICK: DemoSender[] = [
  {
    from: "Northwind Outfitters <deals@northwindoutfitters.example>",
    count: 12,
    newest: 0.2,
    subjects: [
      "48-hour flash sale: 30% off outerwear",
      "New arrivals for the trail",
      "Your weekend picks are here",
    ],
  },
  {
    from: "The Daily Brief <briefing@dailybrief.example>",
    count: 40,
    newest: 0.1,
    subjects: [
      "Morning Brief: markets edge higher",
      "Morning Brief: what to watch today",
      "Evening Brief: the day in five stories",
    ],
  },
  {
    from: "=?UTF-8?Q?Caf=C3=A9_Lumi=C3=A8re?= <bonjour@cafelumiere.example>",
    count: 4,
    newest: 1.5,
    subjects: [
      "Seasonal menu: autumn pastries",
      "Your loyalty reward is waiting",
    ],
  },
  {
    from: "Pixel & Pine Studio <hello@pixelpine.example>",
    count: 3,
    newest: 4,
    subjects: [
      "Free icon pack for subscribers",
      "Design tips: color in dark mode",
    ],
  },
  {
    from: "Harbor Fitness <team@harborfitness.example>",
    count: 8,
    newest: 0.8,
    subjects: ["Your weekly class schedule", "New: sunrise yoga on Saturdays"],
  },
  {
    from: "Gadget Grove <offers@gadgetgrove.example>",
    count: 9,
    newest: 0.4,
    subjects: [
      "Deal of the day: noise-cancelling headphones",
      "Price drop on items you viewed",
    ],
  },
  {
    from: "Brightside Books <newsletter@brightsidebooks.example>",
    count: 5,
    newest: 2.5,
    subjects: ["Staff picks for November", "Author Q&A: behind the mystery"],
  },
  {
    from: "Summit Air <news@summitair.example>",
    count: 6,
    newest: 1.2,
    subjects: ["Fares from $59 this week", "Earn double miles on winter trips"],
  },
  {
    from: "Greenleaf Grocers <weekly@greenleafgrocers.example>",
    count: 4,
    newest: 3,
    subjects: ["This week's fresh deals", "Recipe: one-pan harvest chicken"],
  },
  {
    from: "Codecraft Weekly <digest@codecraft.example>",
    count: 4,
    newest: 5,
    subjects: [
      "Codecraft Weekly #212: type-safe APIs",
      "Codecraft Weekly #213: profiling in production",
    ],
  },
  {
    from: "Lumen Home <hello@lumenhome.example>",
    count: 3,
    newest: 9,
    subjects: [
      "Cozy lighting ideas for long nights",
      "Members save 15% this weekend",
    ],
  },
  {
    from: '"Velo Supply Co." <ride@velosupply.example>',
    count: 2,
    newest: 12,
    subjects: ["Winter riding gear checklist", "Tune-up season: book now"],
  },
  {
    from: "Atlas Travel Club <club@atlastravel.example>",
    count: 5,
    newest: 6,
    subjects: [
      "Hidden gems: 7 cities to visit in spring",
      "Your member perks this month",
    ],
  },
  {
    from: "Moonbeam Games <news@moonbeamgames.example>",
    count: 3,
    newest: 2,
    subjects: ["Patch notes 2.4 are live", "Weekend double XP event"],
  },
  {
    from: "Riverbend Credit Union <updates@riverbendcu.example>",
    count: 2,
    newest: 15,
    subjects: [
      "Your monthly financial wellness tips",
      "Rates update for savings accounts",
    ],
  },
  {
    from: "Petal & Stem <bloom@petalandstem.example>",
    count: 3,
    newest: 7,
    subjects: [
      "Fresh bouquets for the weekend",
      "Free delivery on orders over $40",
    ],
  },
];

const FALLS_BACK_TO_EMAIL: DemoSender[] = [
  {
    from: "Urban Threads <style@urbanthreads.example>",
    count: 7,
    newest: 0.6,
    subjects: ["Last chance: end-of-season sale", "Styled for you: new looks"],
  },
  {
    from: "Starlight Cinemas <tickets@starlightcinemas.example>",
    count: 4,
    newest: 3.5,
    subjects: [
      "Now showing: this week's premieres",
      "Members' Tuesday: half-price tickets",
    ],
  },
  {
    from: "QuickCart <promo@quickcart.example>",
    count: 6,
    newest: 1,
    subjects: ["Your cart misses you", "Free shipping ends at midnight"],
  },
];

const FALLS_BACK_TO_MANUAL: DemoSender[] = [
  {
    from: "Nimbus Cloud Storage <news@nimbuscloud.example>",
    count: 2,
    newest: 10,
    subjects: [
      "Product update: faster sync",
      "Your storage report for October",
    ],
  },
];

const REDIRECTED: DemoSender[] = [
  {
    from: "Orbit Mobile <offers@orbitmobile.example>",
    count: 3,
    newest: 4.5,
    subjects: [
      "Upgrade offer: new phones from $0 down",
      "Bring a friend, get a month free",
    ],
  },
];

const EMAIL_ONLY: DemoSender[] = [
  {
    from: "Maple Street Bakery <hello@maplestreetbakery.example>",
    count: 3,
    newest: 2.2,
    subjects: ["Fresh sourdough every Friday", "Holiday pre-orders are open"],
  },
  {
    from: "The Indie Dev Digest <editor@indiedevdigest.example>",
    count: 2,
    newest: 8,
    subjects: ["Issue 48: shipping solo", "Issue 49: pricing your first app"],
  },
  {
    from: "Community Garden Collective <news@gardencollective.example>",
    count: 2,
    newest: 11,
    subjects: ["Volunteer day this Saturday", "Seed swap recap"],
    alsoAs: "Rosa Marsh",
  },
  {
    from: "Old Town Hardware <store@oldtownhardware.example>",
    count: 1,
    newest: 20,
    subjects: ["Snow shovels are back in stock"],
  },
];

const HTTP_LINK_ONLY: DemoSender[] = [
  {
    from: "Sunset Wine Club <cellar@sunsetwineclub.example>",
    count: 3,
    newest: 5.5,
    subjects: ["Your November tasting notes", "Members-only: library vintages"],
  },
  {
    from: "Retro Arcade Monthly <mail@retroarcade.example>",
    count: 1,
    newest: 18,
    subjects: ["High scores of the month"],
  },
  {
    from: "Bargain Basement <deals@bargainbasement.example>",
    count: 10,
    newest: 0.3,
    subjects: [
      "Clearance: up to 70% off",
      "Doorbusters start now",
      "Today only: buy one, get one",
    ],
  },
  {
    from: "Peak Performance Coaching <coach@peakcoaching.example>",
    count: 2,
    newest: 13,
    subjects: [
      "Free webinar: build better habits",
      "Your 5-minute morning routine",
    ],
  },
];

const FAILS_DKIM: DemoSender[] = [
  {
    from: "Coastal Living Magazine <subscriptions@coastalliving.example>",
    count: 4,
    newest: 6.5,
    subjects: [
      "Subscriber exclusive: beach house tours",
      "Renew now and save 40%",
    ],
  },
  {
    from: "FreshMeal Kits <hello@freshmealkits.example>",
    count: 5,
    newest: 1.8,
    subjects: ["Your next box ships Tuesday", "New on the menu: miso salmon"],
  },
];

/** The demo mailbox's newsletters, grouped by how they unsubscribe. */
export const SENDERS_BY_KIND: { kind: Kind; senders: DemoSender[] }[] = [
  { kind: "ok", senders: ONE_CLICK },
  { kind: "fail-mailto", senders: FALLS_BACK_TO_EMAIL },
  { kind: "fail-manual", senders: FALLS_BACK_TO_MANUAL },
  { kind: "redirect", senders: REDIRECTED },
  { kind: "mailto", senders: EMAIL_ONLY },
  { kind: "http", senders: HTTP_LINK_ONLY },
  { kind: "dkim-fail", senders: FAILS_DKIM },
];
