// lib/public-updates.js
//
// Curated, public-safe release notes for the December 2026 releases.
// They are compiled from git history (one entry per day, timestamp = that day's last commit)
// and merged into GET /api/updates so they ship with the code and never depend on a manual DB insert.
//
// Keep these notes user-facing: no credentials, internal hostnames, vulnerability details,
// private endpoints, database collections or infrastructure secrets.

const HKT = (s) => new Date(s.replace(' ', 'T') + ':00+08:00').toISOString();
const LATEST_TIME = '2026-12-15 21:13';

export const curatedUpdates = [
  {
    badge: 'new', badgeText: '#118', time: LATEST_TIME, title: '6.9.0', date: HKT(LATEST_TIME),
    content: '<ul>' +
      '<li>A refreshed interface across the top bar, home dashboard, problem list, problem details, Bookmarked Problems, submissions and leaderboard: clearer cards, compact pagination, easier filters, a cleaner updates timeline and a personal rank card on the leaderboard.</li>' +
      '<li>Problem list column headings now show the active sort direction at a glance, and clicking a sortable heading orders the list by that column.</li>' +
      '<li>The problem ID filter now accepts partial IDs, regular expressions and <code>%</code> wildcards. Searching <code>001</code> finds every ID that contains it.</li>' +
      '<li>Difficulty badges for levels 7-9 now animate with smoothly changing colours and patterns based on the decimal rating.</li>' +
      '<li>Practice papers gain custom cover fields and per-question figures; sign-in and session reliability have also been improved, and Recent Solves on the home page no longer previews answers.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#117', time: '2026-12-13 18:19', title: '6.8.0', date: HKT('2026-12-13 18:19'),
    content: '<ul>' +
      '<li>Energy arrives on the Study Map: a regular stele costs 1 energy and a GATE crystal costs 3. Refill packs are available in the shop.</li>' +
      '<li>New daily quests reward energy and tokens: claim a free energy gift and earn rewards for solving three problems.</li>' +
      '<li>The Study Pass now has dynamic pricing based on map progress and rating, with bulk bundles and hourly flash offers.</li>' +
      '<li>Passes can miss their target; a failure now plays a shatter animation. Clear a passed problem yourself afterwards for a chance to win the pass back with a special crystal effect.</li>' +
      '<li>Energy and daily quest icons now use crisp lightning and star symbols.</li>' +
    '</ul>',
  },
  {
    badge: 'info', badgeText: '#116', time: '2026-12-12 14:07', title: '6.7.1-fix', date: HKT('2026-12-12 14:07'),
    content: '<ul>' +
      '<li>Difficulty ratings are more consistent and stable, with a complete 1-9 rubric scale behind each score.</li>' +
      '<li>The difficulty badge now glows softly when a detailed radar breakdown is available.</li>' +
      '<li>General maintenance and reliability improvements behind the scenes.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#115', time: '2026-12-11 22:12', title: '6.7.0', date: HKT('2026-12-11 22:12'),
    content: '<ul>' +
      '<li>Every rated problem now has an eight-dimension difficulty breakdown: click the level badge on a problem to open its radar chart.</li>' +
      '<li>Difficulty ratings have been refined to give a clearer picture of what makes a problem challenging.</li>' +
      '<li>Problems without enough rating detail show a plain label instead of a misleading button.</li>' +
      '<li>Difficulty estimation now runs in the background, so editing pages stay responsive.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#114', time: '2026-12-10 20:03', title: '6.6.0', date: HKT('2026-12-10 20:03'),
    content: '<ul>' +
      '<li>Chapter chests can now score a critical bonus, lighting up extra shards with a golden glow.</li>' +
      '<li>The Tokens hub gets a dedicated streak card, and streak milestones now adapt to your rating.</li>' +
      '<li>The leaderboard adds a By Map ranking based on the stars collected across the Study Map.</li>' +
      '<li>Study Pass bundles arrive in the shop, and missing a day now only costs one day of your streak.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#113', time: '2026-12-09 20:05', title: '6.5.0', date: HKT('2026-12-09 20:05'),
    content: '<ul>' +
      '<li>Chapter backgrounds and improved terrain bring every region of the Study Map to life.</li>' +
      '<li>Problems you have already cleared can be solved again, with progress and rewards updated cleanly.</li>' +
      '<li>The Study Pass panel now closes after use, and unlock effects are centred on your crystals accurately.</li>' +
      '<li>Loot chest previews show clear rewards per slot, with smoother scrolling on iPad.</li>' +
    '</ul>',
  },
  {
    badge: 'info', badgeText: '#112', time: '2026-12-08 19:05', title: '6.4.1-fix', date: HKT('2026-12-08 19:05'),
    content: '<ul>' +
      '<li>Study Map performance tune-up for tablets and phones: large maps use less memory and stay smooth while scrolling.</li>' +
      '<li>Weather effects now cover only the visible area, reducing lag on larger chapters.</li>' +
      '<li>Fixed an issue where leaving the map could leave page gestures stuck on iOS devices.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#111', time: '2026-12-07 20:51', title: '6.4.0', date: HKT('2026-12-07 20:51'),
    content: '<ul>' +
      '<li>New GATE crystals guard special routes: fill all of their source crystals with three-star results to break through.</li>' +
      '<li>A new pass lets you clear an unfinished problem inside a GATE crystal.</li>' +
      '<li>Typed expressions on the map are converted accurately for submission, and star updates now appear immediately after solving.</li>' +
      '<li>Map scrolling and weather effects are much faster, and loot rewards show clearer value ranges.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#110', time: '2026-12-06 20:11', title: '6.3.0', date: HKT('2026-12-06 20:11'),
    content: '<ul>' +
      '<li>The Study Map expands with a second world: MO arrives with 18 chapters, 229 new steles and its own landscapes.</li>' +
      '<li>Switch between HA and MO from the hall; progress, stars and start points are stored separately for each map.</li>' +
      '<li>New unlock cinematics: beams of light, shattering locks and crystals turning blue, followed by a shower of rewards from chapter chests.</li>' +
      '<li>Improved touch controls: pinch to zoom, smoother panning and cards that adapt to smaller screens.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#109', time: '2026-12-05 18:21', title: '6.2.0', date: HKT('2026-12-05 18:21'),
    content: '<ul>' +
      '<li>Hand-drawn roads arrive on the Study Map, with a choice of six surface styles.</li>' +
      '<li>Undo now removes one stroke at a time, and placing or moving map markers is more flexible.</li>' +
      '<li>Terrain and decoration layers can be arranged more freely for richer chapter scenes.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#108', time: '2026-12-04 21:01', title: '6.1.0', date: HKT('2026-12-04 21:01'),
    content: '<ul>' +
      '<li>A new pixel-art world opens: a floating-island hall with portals into the Study Map.</li>' +
      '<li>Stele markers become glowing crystal balls with three-star progress and five growth stages.</li>' +
      '<li>New scenery and weather: rivers, sandstorms, void cracks, lightning, fireflies, drifting ash, stardust and snow.</li>' +
      '<li>Smoother unlock animations and refreshed chapter cards make progress easier to follow.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#107', time: '2026-12-03 23:45', title: '6.0.0', date: HKT('2026-12-03 23:45'),
    content: '<ul>' +
      '<li>Welcome to the Study Map: a pixel-art adventure across seven chapters, where every stele holds real problems.</li>' +
      '<li>Clear the problems on a stele to earn up to three stars and unlock the path ahead.</li>' +
      '<li>Chapter reward bars track your total stars and unlock chests at each milestone.</li>' +
      '<li>Your real solve results and rewards are linked to your account.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#106', time: '2026-12-02 23:20', title: '5.15.0', date: HKT('2026-12-02 23:20'),
    content: '<ul>' +
      '<li>Introducing the Game hub: glowing portals lead into a chapter-based adventure map.</li>' +
      '<li>Solve real problems directly on the map and earn stars as you clear each stone.</li>' +
      '<li>Progress, chapter chests and rewards are now saved to your account.</li>' +
      '<li>Answer with a typed value or submit written steps for AI grading.</li>' +
    '</ul>',
  },
  {
    badge: 'new', badgeText: '#105', time: '2026-12-01 22:23', title: '5.14.0', date: HKT('2026-12-01 22:23'),
    content: '<ul>' +
      '<li>New paper generator: choose problems from the library and build a custom practice paper.</li>' +
      '<li>Generated papers are kept in your paper library so they can be reopened and reused.</li>' +
      '<li>Papers can be exported as clean PDFs, ready to print or share.</li>' +
    '</ul>',
  },
];
