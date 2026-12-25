import type { TransportMode, Weather } from '../types';
import type { Action, OptionKind } from '../../ai/protocol';

/**
 * Encounters — small, optional things that happen around the traveller.
 *
 * Everything in this file is FICTION: the people, the shops, the neighbourhood
 * customs. Every line carries `fiction: true` and is never shown with the 「实」 mark;
 * journal entries written from here are stored as `fictional`.
 *
 * Consequences are expressed with the same closed `Action` set a live model uses and
 * go through the same validator, so an encounter can never put the game in a state
 * the world cannot show. Nothing here blocks the player: ignore it and it passes.
 */

export type EncounterSpeaker =
  | 'narrator'
  /** the chosen companion; the line is skipped when travelling alone */
  | 'companion'
  /** a defined character (they are marked as met when they speak) */
  | { npc: string }
  /** an unnamed bystander */
  | { name: string; role?: string };

export interface EncounterLine {
  who: EncounterSpeaker;
  /** plain text, or per-companion variants keyed by companion id (for `who: 'companion'`) */
  text: string | Record<string, string>;
  fiction: true;
}

export interface EncounterChoice {
  label: string;
  kind: OptionKind;
  lines: EncounterLine[];
  actions?: Action[];
}

export interface EncounterDef {
  id: string;
  /** short internal title (also sent to a live model as the event's description) */
  title: string;
  /** 'message' = a note from someone met earlier, delivered to the inbox */
  kind: 'encounter' | 'message';
  where: {
    mode: 'place' | 'transit';
    /** destination ids (transit: the destination being travelled to / within) */
    dest?: string[];
    node?: string[];
    transport?: TransportMode[];
  };
  when?: {
    weather?: Weather[];
    /** local time window [from, to), hours */
    tod?: [number, number];
    /** needs at least this many nodes visited in the current destination */
    minNodes?: number;
    /** true: only with a companion */
    companion?: boolean;
    /** other encounters that must already have happened */
    seen?: string[];
    /** characters the player must have talked to */
    met?: string[];
    /** the player must NOT be in this destination (messages from afar) */
    away?: string;
  };
  /** relative likelihood among eligible encounters */
  weight: number;
  /** false: may repeat after `cooldownHours` of in-game time */
  once: boolean;
  cooldownHours?: number;
  lines: EncounterLine[];
  /** applied when the encounter starts */
  actions?: Action[];
  /** optional follow-ups; ignoring them is always fine */
  choices?: EncounterChoice[];
}

const n = (text: string): EncounterLine => ({ who: 'narrator', text, fiction: true });
const c = (text: Record<string, string>): EncounterLine => ({ who: 'companion', text, fiction: true });
const p = (npc: string, text: string): EncounterLine => ({ who: { npc }, text, fiction: true });
const x = (name: string, role: string, text: string): EncounterLine => ({ who: { name, role }, text, fiction: true });

export const ENCOUNTERS: EncounterDef[] = [
  /* ───────────────────────────── 路上 ───────────────────────────── */
  {
    id: 'train-traveller',
    title: '登山火车上，对面坐着一位走了十四个月的旅人',
    kind: 'encounter',
    where: { mode: 'transit', transport: ['train'], dest: ['switzerland'] },
    weight: 5,
    once: true,
    lines: [
      n('对面的座位上，一个晒得很黑的女人把一张折了很多次的纸地图摊在小桌板上，用铅笔在上面画了一道。'),
      p('ch-hiker', '抱歉，占了你半张桌子。我在算今天还剩多少上坡——纸上看只有三厘米，脚会有不同意见。'),
    ],
    actions: [{ type: 'meet', npc: 'ch-hiker' }],
    choices: [
      {
        label: '问她走了多久',
        kind: 'ask',
        lines: [
          p('ch-hiker', '十四个月。从波尔图出发，一路往东，现在算是快绕回来了。别问我最喜欢哪儿——我只能告诉你，最慢的那班车在哪儿。'),
          n('列车进站前，她把地图折好塞回包里：「我去山上的草甸。山谷就这么宽，说不定还会碰见。」'),
        ],
        actions: [
          { type: 'affinity', npc: 'ch-hiker', delta: 1 },
          { type: 'npc_note', npc: 'ch-hiker', note: '在登山火车上聊过她走了十四个月的事' },
          { type: 'remember', text: '在登山火车上遇到一位走了十四个月的旅人', kind: 'person' },
        ],
      },
      {
        label: '点点头，继续看窗外',
        kind: 'leave',
        lines: [n('她笑了一下，低头接着画她的线。窗外，湖正一点一点变小。')],
      },
    ],
  },
  {
    id: 'flight-cloud-kid',
    title: '飞机上，前排的小孩问云上能不能走人',
    kind: 'encounter',
    where: { mode: 'transit', transport: ['flight'] },
    weight: 3,
    once: false,
    cooldownHours: 60,
    lines: [
      n('前排一个小孩把脸贴在舷窗上，问他妈妈：云上面可以走人吗？他妈妈想了想，说：可以，但是要很轻。'),
      c({
        zhouyu: '……答得好。',
        xiaoman: '我小时候也问过！我妈说「你去试试」。所以我现在什么都敢吃。',
        gu: '要是当年有学生这么问，我大概会布置一篇作文。答案不要紧，要紧的是他肯往窗外看。',
      }),
    ],
  },
  {
    id: 'road-sheep',
    title: '1号公路上，三只羊挡住了车',
    kind: 'encounter',
    where: { mode: 'transit', transport: ['road'], dest: ['iceland'] },
    weight: 4,
    once: false,
    cooldownHours: 30,
    lines: [
      n('车慢了下来。三只羊站在公路正中间，其中一只转过头看了看车灯，没有让开的意思。'),
      c({
        zhouyu: '不急。它们先来的。',
        xiaoman: '按喇叭啊！……别按，它在看我。它是不是知道我喝过羊肉汤。',
        gu: '夏天它们满山跑，没有围栏。在这条路上，羊有先行权——不是法律，是事实。',
      }),
      n('过了一分多钟，领头的那只才慢慢走下路肩，另外两只跟着。车重新开动。'),
    ],
  },

  /* ───────────────────────────── 瑞士 ───────────────────────────── */
  {
    id: 'cafe-owner-youth',
    title: '咖啡馆老板讲起年轻时在里昂厨房里的一张明信片',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-cafe'] },
    weight: 5,
    once: true,
    lines: [
      n('马蒂亚斯擦着杯子走过来，在你桌边停下，看了一眼窗外的山。'),
      p('ch-cafe-owner', '我二十几岁的时候发过誓，这辈子再也不要看见这座山。你猜我后来在里昂的后厨，墙上贴的是什么？——就是它。一张明信片，油烟熏得发黄。'),
    ],
    choices: [
      {
        label: '「后来呢？」',
        kind: 'ask',
        lines: [
          p('ch-cafe-owner', '后来有天，我师傅指着它问：这是哪儿？我说是我老家。她说：那你还在这儿切洋葱干什么。……这句话，我又切了八年洋葱才听懂。'),
          n('他把擦好的杯子举起来，对着窗外的雪山照了照，放回架子上。'),
        ],
        actions: [
          { type: 'affinity', npc: 'ch-cafe-owner', delta: 1 },
          { type: 'npc_note', npc: 'ch-cafe-owner', note: '听他讲过里昂后厨墙上那张明信片' },
          { type: 'remember', text: '听咖啡馆老板讲了他年轻时的事', kind: 'person' },
        ],
      },
      {
        label: '只是听着',
        kind: 'leave',
        lines: [n('他没等你回答，自己笑了笑，端着杯子回吧台去了。')],
      },
    ],
  },
  {
    id: 'rain-at-lake',
    title: '湖边突然下起了雨，可以去咖啡馆躲一躲',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-lake'] },
    when: { weather: ['clear', 'cloudy'], tod: [9.5, 17.3] },
    weight: 3,
    once: false,
    cooldownHours: 40,
    lines: [
      n('山那边的云不知什么时候压了过来。先是栈桥的木板上出现几个深色的圆点，然后整片湖面起了毛。'),
      c({
        zhouyu: '下雨了。……湖的颜色变了，你看。',
        xiaoman: '下雨了下雨了！我就说早上那片云长得不老实。咖啡馆，现在，立刻。',
        gu: '湿空气被山一挡，就是这样，来得快，去得也快——不过我们没带伞。',
      }),
    ],
    actions: [
      { type: 'set_weather', weather: 'rain' },
      { type: 'remember', text: '在湖边遇上了一场急雨', kind: 'weather' },
    ],
    choices: [
      {
        label: '去木屋咖啡馆躲雨',
        kind: 'go',
        lines: [n('你沿着湖岸小跑起来。木屋的烟囱在雨里冒着白烟。')],
        actions: [{ type: 'goto_node', node: 'ch-cafe' }],
      },
      {
        label: '就在雨里站一会儿',
        kind: 'wait',
        lines: [n('雨不大，打在湖面上是密密的一层。远处的船屋里，刷子的声音停了一下，又继续。')],
        actions: [
          { type: 'advance_time', hours: 0.3 },
          { type: 'bond', delta: 1 },
        ],
      },
    ],
  },
  {
    id: 'lake-swimmer',
    title: '清晨的湖里，有位老太太在游泳',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-lake'] },
    when: { tod: [6, 10.5], weather: ['clear', 'cloudy'] },
    weight: 3,
    once: true,
    lines: [
      n('栈桥另一头，一位头发花白的女士把浴袍叠好放在木板上，没有试水温，径直走下了梯子。她游得很慢，头始终露在水面上，像在湖里散步。'),
      c({
        zhouyu: '……这个水温。',
        xiaoman: '我看着都冷。她上来以后一定吃得下三个牛角包，我赌。',
        gu: '这边不少老人一年四季下水。我是佩服的——佩服，但是不学。',
      }),
    ],
  },
  {
    id: 'alphorn-practice',
    title: '草甸上，村里的长号小组在练习（虚构的村中小事）',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-alp'] },
    when: { tod: [12.5, 18.5] },
    weight: 4,
    once: true,
    lines: [
      n('牧人木屋后面传来一声很长、很低的号声，中间破了一个音。三个上了年纪的男人站成一排，面前各立着一支比人还长的木号——是村里的长号小组在练习。'),
      c({
        zhouyu: '……破音的那一下，比吹对的好听。',
        xiaoman: '他们吹得脸都红了！你说这东西是怎么弄上山的，扛着吗？',
        gu: '从前山上山下喊话、唤牛，靠的就是这个。山谷是它的音箱。',
      }),
    ],
    choices: [
      {
        label: '坐下来听完这一曲',
        kind: 'wait',
        lines: [n('曲子很慢，每个音都拖到对面的岩壁把它送回来。吹完，最年长的那位朝你这边点了点头，像是谢幕，又像只是在换气。')],
        actions: [
          { type: 'advance_time', hours: 0.3 },
          { type: 'journal', title: '草甸上的长号练习', text: '牧人木屋后面，三位老人对着北壁练习长号，中间破了一个音。每个音都要等对面的岩壁把它送回来，才吹下一个。' },
          { type: 'remember', text: '在草甸上听了一场长号练习', kind: 'place' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '远远听着，继续走',
        kind: 'leave',
        lines: [n('号声跟了你很久，直到被牛铃盖过去。')],
      },
    ],
  },
  {
    id: 'alp-couple-photo',
    title: '一对老夫妻想拍合影，请你帮忙',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-alp', 'is-falls'] },
    when: { tod: [9, 18] },
    weight: 3,
    once: true,
    lines: [n('一对头发全白的老夫妻站在不远处，轮流举着一台小相机，怎么也拍不到两个人。老先生朝你这边看了一眼，有点不好意思地笑了。')],
    choices: [
      {
        label: '帮他们拍一张',
        kind: 'do',
        lines: [n('你接过相机。取景框里，老太太把老先生歪了的领子翻好，两个人站得笔直。你按了三次快门，他们坚持只要第一张——「第一张最像我们。」')],
        actions: [
          { type: 'journal', title: '替一对老夫妻拍了合影', text: '他们轮流举着相机，怎么也拍不到两个人。我按了三次快门，他们只要第一张，说第一张最像他们。' },
          { type: 'remember', text: '帮一对老夫妻拍了合影', kind: 'person' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '装作没看见',
        kind: 'leave',
        lines: [n('你移开了目光。过了一会儿，一个路过的年轻人接过了相机。')],
      },
    ],
  },
  {
    id: 'cafe-jass',
    title: '壁炉边，四个老人在打雅斯牌',
    kind: 'encounter',
    where: { mode: 'place', node: ['ch-cafe'] },
    when: { tod: [15.5, 22] },
    weight: 3,
    once: true,
    lines: [
      n('壁炉边的圆桌上，四个老人在打一种你没见过的牌，出牌的时候把牌重重拍在桌上。记分用的是一块小石板和半截粉笔。'),
      p('ch-cafe-owner', '雅斯牌。别问规则，我解释过一次，那位客人第二天才走出这扇门。'),
    ],
    choices: [
      {
        label: '站在旁边看一局',
        kind: 'wait',
        lines: [n('牌你一张也没看懂，倒是看懂了别的：戴鸭舌帽的那位每次快赢了就摸一下耳朵。一局结束，输的人去吧台付了四杯咖啡的钱，谁也没说话。')],
        actions: [
          { type: 'advance_time', hours: 0.4 },
          { type: 'remember', text: '在咖啡馆看老人们打了一局牌', kind: 'place' },
        ],
      },
      {
        label: '回到自己的座位',
        kind: 'leave',
        lines: [n('拍牌的声音隔一会儿响一下，像另一种壁炉。')],
      },
    ],
  },

  /* ───────────────────────────── 京都 ───────────────────────────── */
  {
    id: 'kyo-hidden-shop',
    title: '东山的楼梯底下，藏着一家旧版画店',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-street'] },
    when: { tod: [10, 20] },
    weight: 4,
    once: true,
    lines: [n('一段不起眼的楼梯底下亮着一盏小灯。门帘上没有店名，只印着一只蓝色的兔子。')],
    choices: [
      {
        label: '掀开门帘看看',
        kind: 'go',
        lines: [
          n('里面只有三张榻榻米大，从地板到天花板都是旧的木版画和线装书。看店的老太太没有抬头，只说了句「慢慢看」。'),
          n('你翻到一张褪色的版画，画的正是外面这条坡道——路上没有游客，只有一个挑担子的人。'),
        ],
        actions: [
          { type: 'advance_time', hours: 0.4 },
          { type: 'journal', title: '楼梯下的旧版画店', text: '东山坡道旁一段楼梯底下，有一家只有三张榻榻米大的旧书与版画店，门帘上印着一只蓝兔子。在一张褪色的版画里，看到了没有游客的同一条街。' },
          { type: 'remember', text: '钻进楼梯底下的旧版画店', kind: 'place' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '记下位置，不打扰',
        kind: 'leave',
        lines: [n('你记住了那只蓝兔子的位置。也许下次。')],
      },
    ],
  },
  {
    id: 'kyo-lanterns',
    title: '傍晚，街坊在水渠里放纸灯（虚构的街区小习俗）',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-street'] },
    when: { tod: [18, 21.5] },
    weight: 5,
    once: true,
    lines: [
      n('坡道下面的小水渠边蹲着几个孩子和大人，手里捧着掌心大小的纸灯。'),
      x('街坊的老人', '住在坡道上的人', '这条街自己的规矩。每年这个时候，各家放一盏，顺水漂到街尾。没什么来历，我小时候就这么放了。'),
    ],
    choices: [
      {
        label: '接过一盏，放进水里',
        kind: 'do',
        lines: [n('纸灯比想象的轻。你松开手，它晃了两下才站稳，跟着前面几盏拐过石桥，在雨点打出的波纹里一明一暗。孩子们追着灯跑远了。')],
        actions: [
          { type: 'advance_time', hours: 0.3 },
          { type: 'journal', title: '水渠里的纸灯', text: '东山坡道下的水渠边，街坊们在放掌心大的纸灯。我也放了一盏，看它拐过石桥，漂向街尾。' },
          { type: 'remember', text: '在东山的水渠里放了一盏纸灯', kind: 'place' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '站在桥上看',
        kind: 'wait',
        lines: [n('十几点暖黄的光排成一条歪歪扭扭的线，从你脚下的桥洞穿了过去。')],
        actions: [{ type: 'remember', text: '在石桥上看纸灯漂过水渠', kind: 'place' }],
      },
    ],
  },
  {
    id: 'kyo-sign',
    title: '两个旅人读不懂门上的「準備中」',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-street'] },
    when: { tod: [9, 19] },
    weight: 3,
    once: true,
    lines: [n('两个背着大包的年轻人站在一扇木门前，对着门上的小木牌研究了半天。牌子上写着「準備中」。其中一个已经把手放在了门把上。')],
    choices: [
      {
        label: '告诉他们：还没开门',
        kind: 'do',
        lines: [n('「准备中——就是还在准备，没开始营业。」你比划着解释。两个人恍然大悟，其中一个掏出本子，把这三个字照着描了下来，描得像一幅画。')],
        actions: [
          { type: 'journal', title: '帮人读懂了一块门牌', text: '两个旅人差点推开一扇挂着「準備中」的门。汉字帮了忙：我认得，他们不认得。其中一个把这三个字描进了本子里。' },
          { type: 'remember', text: '帮两个旅人读懂了门上的牌子', kind: 'person' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '看看会发生什么',
        kind: 'wait',
        lines: [n('门没推开。里面传来一声客气的「不好意思——」，两个人连连鞠躬退了出来，脸红到了耳朵。')],
      },
    ],
  },
  {
    id: 'rain-at-torii',
    title: '稻荷山上下起了雨，可以下山去茶屋',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-torii'] },
    when: { weather: ['clear', 'fog'], tod: [6, 17] },
    weight: 3,
    once: false,
    cooldownHours: 40,
    lines: [
      n('雨是先落在树冠上的，过了一会儿才落到人身上。朱红色的柱子一根一根变深了。'),
      c({
        zhouyu: '……这样好。人会少。',
        xiaoman: '完了，我的鞋。——不过说真的，淋湿的鸟居好看多了，像刚上过漆。',
        gu: '山里的雨，树先知道。你看柱子根上颜色深的那一截，就是常年溅水的高度。',
      }),
    ],
    actions: [
      { type: 'set_weather', weather: 'rain' },
      { type: 'remember', text: '在千本鸟居下遇上了雨', kind: 'weather' },
    ],
    choices: [
      {
        label: '下山，去茶屋坐坐',
        kind: 'go',
        lines: [n('你顺着来路往下走。鸟居一道接一道地替你挡着雨。')],
        actions: [{ type: 'goto_node', node: 'kyo-tea' }],
      },
      {
        label: '在鸟居下面慢慢走',
        kind: 'wait',
        lines: [n('雨被一道道门挡去了大半，只从缝隙里斜着漏进来。整条山道只剩下脚步声。')],
        actions: [
          { type: 'advance_time', hours: 0.4 },
          { type: 'bond', delta: 1 },
        ],
      },
    ],
  },
  {
    id: 'torii-cat',
    title: '石狐狸的基座上，蹲着一只真的猫',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-torii'] },
    when: { tod: [5.5, 11] },
    weight: 4,
    once: true,
    lines: [
      n('一尊石狐狸的基座上蹲着一只真的猫，橘色的，姿势和头顶的狐狸一模一样。路过的神职朝它微微点了下头，像在跟同事打招呼。'),
      c({
        zhouyu: '别动。……好了，拍到了。',
        xiaoman: '它在上班！你看那个表情，绝对是在上班。',
        gu: '狐狸是正式的使者，这一位大概算临时工。',
      }),
    ],
  },
  {
    id: 'tea-persimmons',
    title: '茶屋里，一位熟客留下了两个柿子',
    kind: 'encounter',
    where: { mode: 'place', node: ['kyo-tea'] },
    weight: 4,
    once: true,
    lines: [
      n('靠柱子的位置上，一位老先生喝完了茶，从布包里取出两个柿子，端端正正摆在茶托旁边，起身走了。千鹤过来收碗，看见柿子，停了一下。'),
      p('kyo-okami', '是他家院子里那棵树结的。每年头两个，他都放在这里，一句话也不说。……我也一句话都不说。这样，已经很多年了。'),
    ],
    actions: [{ type: 'npc_note', npc: 'kyo-okami', note: '见过那位留下柿子的熟客' }],
  },

  /* ───────────────────────────── 冰岛 ───────────────────────────── */
  {
    id: 'beach-glove',
    title: '黑沙滩上，一只红手套被风吹着跑',
    kind: 'encounter',
    where: { mode: 'place', node: ['is-beach'] },
    weight: 4,
    once: true,
    lines: [n('一只红色的毛线手套贴着黑沙滚过来，被风推着，走走停停。几十米外，一个穿黄色雨衣的小女孩正低头在口袋里找什么。')],
    choices: [
      {
        label: '追上手套，还给她',
        kind: 'do',
        lines: [n('你踩住手套的时候，它已经湿了一半。小女孩接过去，认真地看了看，把它戴在了你没料到的地方——她背包上一只布海鹦的头上。「是它的帽子。」她说。')],
        actions: [
          { type: 'journal', title: '一只红手套', text: '黑沙滩上追回一只被风吹跑的红手套。原来它不是手套，是一只布海鹦的帽子。' },
          { type: 'remember', text: '在黑沙滩上追回了一只红手套', kind: 'person' },
          { type: 'bond', delta: 1 },
        ],
      },
      {
        label: '朝她喊一声',
        kind: 'ask',
        lines: [n('风把你的声音吹散了一半，不过她回头了。她跑过来捡起手套，朝你挥了挥，又跑回大人身边。')],
      },
    ],
  },
  {
    id: 'beach-knitting',
    title: '路边小屋里，几位妇人在交换毛衣花样（虚构的本地小聚）',
    kind: 'encounter',
    where: { mode: 'place', node: ['is-beach'] },
    when: { tod: [11, 19] },
    weight: 3,
    once: true,
    lines: [n('路边小屋靠窗的那张桌子被四位妇人占了。桌上摊着几张画满小格子的纸，每人手里一团毛线——她们在交换毛衣领口那一圈花纹的图样。')],
    choices: [
      {
        label: '凑过去看看图样',
        kind: 'ask',
        lines: [
          x('织毛衣的妇人', '小屋里的本地人', '这一圈是我外婆传下来的，叫「浪」。那一圈是她家的，叫「不是浪」。我们争了二十年了。'),
          n('她把图纸转过来给你看。两种花纹，你看了很久，确实不太一样。'),
        ],
        actions: [
          { type: 'journal', title: '小屋里的编织圈', text: '黑沙滩路边的小屋里，四位妇人在交换毛衣领口的花样。一种叫「浪」，另一种叫「不是浪」，她们为此争了二十年。' },
          { type: 'remember', text: '看了一桌人交换毛衣的花样', kind: 'person' },
        ],
      },
      {
        label: '不打扰她们',
        kind: 'leave',
        lines: [n('织针相碰的声音很轻，和外面的浪声隔着一层玻璃。')],
      },
    ],
  },
  {
    id: 'falls-red-raincoats',
    title: '瀑布的水雾里，一家人穿着同款红雨衣',
    kind: 'encounter',
    where: { mode: 'place', node: ['is-falls'] },
    when: { weather: ['clear'], tod: [10.5, 17.5] },
    weight: 3,
    once: true,
    lines: [
      n('水雾里站着一家四口，都穿着同款的红色雨衣。最小的那个张开手臂冲进彩虹里，回头大喊了一句什么，被瀑布声盖住了。他的父母同时举起了手机。'),
      c({
        zhouyu: '雨衣的红，在这里很好看。',
        xiaoman: '他喊的是「我抓到了」。我看口型看出来的，别问我怎么会的。',
        gu: '彩虹是抓不到的，你往前它也往前。不过这个道理，不用急着告诉他。',
      }),
    ],
  },
  {
    id: 'lagoon-ice-turn',
    title: '冰河湖里，一块浮冰翻了个身',
    kind: 'encounter',
    where: { mode: 'place', node: ['is-lagoon'] },
    when: { tod: [19, 24] },
    weight: 4,
    once: false,
    cooldownHours: 30,
    lines: [
      n('湖心传来一声闷响，像远处有人关上一扇很重的门。一块浮冰慢慢翻了个身，露出一直藏在水下的那一面——是透明的蓝。'),
      p('is-guide', '它翻身了。记一下时间。……没什么用，我就是什么都记。'),
    ],
  },

  /* ───────────────────────────── 远方的消息 ───────────────────────────── */
  /* ───────────────────────────── 巴黎 ───────────────────────────── */
  {
    id: 'paris-ticket',
    title: '旧书里掉出一张车票，背面写着半句话',
    kind: 'encounter',
    where: { mode: 'place', node: ['par-seine'] },
    weight: 5,
    once: true,
    lines: [
      n('你随手翻开一本旧小说，一张发黄的地铁票掉了出来。背面有人用很细的笔写着：「如果下雨，就在——」后面没有了。'),
      c({
        zhouyu: '……没写完的比较好。',
        xiaoman: '在哪儿？！在哪儿啊！谁写字写一半的！我今晚睡不着了。',
        gu: '夹回去吧。说不定写的人哪天还要回来找。',
      }),
    ],
    choices: [
      {
        label: '夹回原来那一页',
        kind: 'do',
        lines: [n('你把车票夹回第八十七页，合上书，放回原位。走出几步，你又回头看了一眼它的书脊，记住了颜色。')],
        actions: [
          { type: 'journal', title: '第八十七页', text: '旧书里掉出一张车票，背面写着「如果下雨，就在——」。我把它夹回了第八十七页。' },
          { type: 'remember', text: '在旧书摊翻到一张只写了半句话的车票', kind: 'place' },
        ],
      },
      {
        label: '问问奥黛尔',
        kind: 'ask',
        lines: [p('par-bouquiniste', '我看看。……这种票早就不用了。写的人要么等到了，要么没等到，反正都已经不下雨了。')],
        actions: [{ type: 'meet', npc: 'par-bouquiniste' }, { type: 'affinity', npc: 'par-bouquiniste', delta: 1 }],
      },
    ],
  },
  {
    id: 'paris-rain-awning',
    title: '一阵雨，半条街的人都挤到了咖啡馆的雨棚下',
    kind: 'encounter',
    where: { mode: 'place', node: ['par-seine'] },
    when: { weather: ['rain'] },
    weight: 6,
    once: true,
    lines: [
      n('雨忽然大了。半条街的人都躲到了红色的雨棚下面，陌生人肩膀挨着肩膀，看雨从棚边上挂成一道帘子。'),
      x('服务生', '咖啡馆', '站着不收钱。站着叹气也不收钱。'),
    ],
    actions: [{ type: 'remember', text: '在咖啡馆的雨棚下和半条街的人一起躲雨', kind: 'weather' }],
  },
  /* ───────────────────────────── 威尼斯 ───────────────────────────── */
  {
    id: 'venice-basket',
    title: '三楼放下一只篮子，绳子卡在了花盆上',
    kind: 'encounter',
    where: { mode: 'place', node: ['ven-rio'] },
    weight: 5,
    once: true,
    lines: [n('一只藤篮从三楼的窗口慢慢放下来，绳子却绕住了二楼的花盆，停在你头顶不远的地方，打着转。楼上探出一个满头卷发夹的脑袋。')],
    choices: [
      {
        label: '踮起脚，帮她解开',
        kind: 'do',
        lines: [
          n('你够了两次才够到。篮子落到地上，里面是一张纸条和几枚硬币：「两个面包，纳内知道哪种。」你替她跑了一趟。篮子升回去的时候，里面少了一颗橘子——它在你手里。'),
        ],
        actions: [
          { type: 'journal', title: '三楼的篮子', text: '替三楼的太太解开了绕在花盆上的绳子，又跑腿买了两个面包。报酬是一颗橘子。' },
          { type: 'remember', text: '帮三楼的太太解开了篮子的绳子，换来一颗橘子', kind: 'person' },
          { type: 'bond', delta: 1 },
        ],
      },
      { label: '仰头看着，给她指方向', kind: 'ask', lines: [n('「左边一点！不，您的左边！」你们用两种语言喊了半分钟，花盆晃了晃，绳子松了。她朝你抛下来一个飞吻。')] },
    ],
  },
  {
    id: 'venice-fog-oar',
    title: '雾里先传来一声「哦——诶」，然后才有船',
    kind: 'encounter',
    where: { mode: 'place', node: ['ven-rio'] },
    when: { weather: ['fog'] },
    weight: 6,
    once: true,
    lines: [
      n('雾里传来一声拖得很长的「哦——诶」。你等了几秒，先看见一片铁做的船头，然后才是船，然后才是人。它从你面前滑过去，又一点一点还给了雾。'),
      c({
        zhouyu: '……我没按快门。有些东西会被拍没的。',
        xiaoman: '我起鸡皮疙瘩了。你看，你看我胳膊。',
        gu: '看不见的拐角，先喊一声。几百年的交通规则，比红绿灯好听。',
      }),
    ],
    actions: [{ type: 'remember', text: '在雾里先听见一条船，然后才看见它', kind: 'weather' }],
  },
  {
    id: 'msg-bouquiniste',
    title: '奥黛尔发来消息：字典有人买了',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['par-bouquiniste'], away: 'paris' },
    weight: 4,
    once: true,
    lines: [n('手机亮了一下。发信人的头像是一只深绿色的箱子。')],
    actions: [{ type: 'inbox', npc: 'par-bouquiniste', text: '有人买走了猫睡的那本字典。猫看了他很久。第二天他把书送回来了，说少了字母 C 也能过。本站通报完毕。——奥黛尔' }],
  },
  {
    id: 'msg-remer',
    title: '莱奥内发来消息：今晚数到五',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['ven-remer'], away: 'venice' },
    weight: 4,
    once: true,
    lines: [n('一条很慢的消息：对方「正在输入」了将近五分钟。')],
    actions: [{ type: 'inbox', npc: 'ven-remer', text: '今晚我数到五。二楼搬来一对年轻人，窗帘还没装，灯很亮。我把睡觉时间推迟了一盏灯。——莱奥内' }],
  },
  {
    id: 'msg-boatman',
    title: '于利托孙女发来消息：船下水了',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['ch-boatman'], away: 'switzerland' },
    weight: 5,
    once: true,
    lines: [n('口袋里震了一下。是一个瑞士的号码——你想起临走前，在船屋的本子上留过联系方式。')],
    actions: [{ type: 'inbox', npc: 'ch-boatman', text: '洛特下水了。漆了两遍，没有漏。你上次站过的那块板，漆也干了。——于利（我孙女打的字。她说要加个笑脸，我没同意。）' }],
  },
  {
    id: 'msg-cafe-owner',
    title: '马蒂亚斯发来消息：今天山红了七分钟',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['ch-cafe-owner'], away: 'switzerland' },
    weight: 4,
    once: true,
    lines: [n('手机亮了一下。发信人的头像是一口铜锅。')],
    actions: [{ type: 'inbox', npc: 'ch-cafe-owner', text: '你听我说，今天山红了足足七分钟，我掐着表的。你坐过的那张桌子现在坐着一对德国人，他们没抬头。可惜了。——马蒂亚斯' }],
  },
  {
    id: 'msg-hiker',
    title: '伊内斯托人带下山的一张便条',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['ch-hiker'], away: 'switzerland' },
    weight: 4,
    once: true,
    lines: [n('一条陌生号码发来的消息，开头写着：「替一位背大包的女士转达——」')],
    actions: [{ type: 'inbox', npc: 'ch-hiker', text: '我翻过那道山口了。这里的人怎么说「一点点」，我还没学会，先欠着。山屋的汤很好，床很短。——伊内斯（这个村子没有信号，我托下山的人替我发的。）' }],
  },
  {
    id: 'msg-okami',
    title: '千鹤寄来一封短笺：青苔长得好',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['kyo-okami'], away: 'kyoto' },
    weight: 5,
    once: true,
    lines: [n('一封很短的邮件，措辞像是用毛笔写的。')],
    actions: [{ type: 'inbox', npc: 'kyo-okami', text: '前略。庭院的苔今年长得好，想来是雨水足的缘故。您坐过的位置，一切照旧。路上天凉，还请多保重。——雨庭 千鹤' }],
  },
  {
    id: 'msg-student',
    title: '凑发来消息：又有人问鸟居晚上关不关',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['kyo-student'], away: 'kyoto' },
    weight: 4,
    once: true,
    lines: [n('手机连震了三下——有人把一句话拆成了三条发。')],
    actions: [{ type: 'inbox', npc: 'kyo-student', text: '说真的，今天又有客人问我「鸟居晚上关不关」——第二个了！我第一个想到的就是告诉你。另外，山上那棵杉树，教授终于肯去看了。——凑' }],
  },
  {
    id: 'msg-guide',
    title: '贡纳尔发来一条只有数据的消息',
    kind: 'message',
    where: { mode: 'place' },
    when: { met: ['is-guide'], away: 'iceland' },
    weight: 5,
    once: true,
    lines: [n('一条消息，来自冰岛的号码。没有称呼，没有标点以外的客气。')],
    actions: [{ type: 'inbox', npc: 'is-guide', text: '今晚 Kp 5，云量百分之十，帽子戴了。她来了四十分钟。你不在。数据如上，不带感情。——贡纳尔' }],
  },
];
