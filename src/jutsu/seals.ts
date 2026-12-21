import type { SealDefinition, SealKey } from '../types';

export const SEALS: SealDefinition[] = [
  {
    classId: 0,
    key: 'rat',
    kanji: '子',
    zhName: '子印',
    jpRomaji: 'Ne (Rat)',
    hotkey: '1',
    imagePath: '/seals/rat.jpg',
    tip: '左手包右手，食指与中指竖直并拢伸出'
  },
  {
    classId: 1,
    key: 'ox',
    kanji: '丑',
    zhName: '丑印',
    jpRomaji: 'Ushi (Ox)',
    hotkey: '2',
    imagePath: '/seals/ox.jpg',
    tip: '双手交握，左手无名指小指与右手食指中指交叉伸直'
  },
  {
    classId: 2,
    key: 'tiger',
    kanji: '寅',
    zhName: '寅印',
    jpRomaji: 'Tora (Tiger)',
    hotkey: '3',
    imagePath: '/seals/tiger.jpg',
    tip: '双手十指交叉，两食指竖直贴合向上（火遁常用收尾印）'
  },
  {
    classId: 3,
    key: 'hare',
    kanji: '卯',
    zhName: '卯印',
    jpRomaji: 'U (Hare)',
    hotkey: '4',
    imagePath: '/seals/hare.jpg',
    tip: '右手握拳横置，左手包住右拳，右手小指伸直'
  },
  {
    classId: 4,
    key: 'dragon',
    kanji: '辰',
    zhName: '辰印',
    jpRomaji: 'Tatsu (Dragon)',
    hotkey: '5',
    imagePath: '/seals/dragon.jpg',
    tip: '双手十指交扣握拢，两拇指指尖相抵立起'
  },
  {
    classId: 5,
    key: 'snake',
    kanji: '巳',
    zhName: '巳印',
    jpRomaji: 'Mi (Snake)',
    hotkey: '6',
    imagePath: '/seals/snake.jpg',
    tip: '双手十指紧扣合拢成拳（豪火球起手印）'
  },
  {
    classId: 6,
    key: 'horse',
    kanji: '午',
    zhName: '午印',
    jpRomaji: 'Uma (Horse)',
    hotkey: '7',
    imagePath: '/seals/horse.jpg',
    tip: '双手手指交扣，两食指指尖相抵成三角形向上'
  },
  {
    classId: 7,
    key: 'ram',
    kanji: '未',
    zhName: '未印',
    jpRomaji: 'Hitsuji (Ram)',
    hotkey: '8',
    imagePath: '/seals/ram.jpg',
    tip: '左手包右手，食指与中指朝上并拢（类似子印但两拇指压住）'
  },
  {
    classId: 8,
    key: 'monkey',
    kanji: '申',
    zhName: '申印',
    jpRomaji: 'Saru (Monkey)',
    hotkey: '9',
    imagePath: '/seals/monkey.jpg',
    tip: '双手掌心上下错开平叠，拇指互勾'
  },
  {
    classId: 9,
    key: 'bird',
    kanji: '酉',
    zhName: '酉印',
    jpRomaji: 'Tori (Bird)',
    hotkey: '0',
    imagePath: '/seals/bird.jpg',
    tip: '指尖交错斜扣，双手食指与小指微翘'
  },
  {
    classId: 10,
    key: 'dog',
    kanji: '戌',
    zhName: '戌印',
    jpRomaji: 'Inu (Dog)',
    hotkey: '-',
    imagePath: '/seals/dog.jpg',
    tip: '右手握拳，左手掌心覆于右拳之上'
  },
  {
    classId: 11,
    key: 'boar',
    kanji: '亥',
    zhName: '亥印',
    jpRomaji: 'I (Boar)',
    hotkey: '=',
    imagePath: '/seals/boar.jpg',
    tip: '双手平展掌心向下，指尖相对微弯拱起'
  },
  {
    classId: 14,
    key: 'mizunoe',
    kanji: '壬',
    zhName: '壬印',
    jpRomaji: 'Mizunoe',
    hotkey: 'M',
    imagePath: '/seals/mizunoe.jpg',
    tip: '单手立掌于胸前（水遁·水龙弹核心印）'
  },
  {
    classId: 12,
    key: 'gassho',
    kanji: '合掌',
    zhName: '合掌',
    jpRomaji: 'Gassho',
    hotkey: 'Backspace',
    imagePath: '/seals/gassho.jpg',
    tip: '双手掌心相对合十（清空当前印记序列）'
  }
];

export const SEAL_BY_KEY: Record<SealKey, SealDefinition> = Object.fromEntries(
  SEALS.map((s) => [s.key, s])
) as Record<SealKey, SealDefinition>;

export const SEAL_BY_CLASS_ID: Map<number, SealDefinition> = new Map(
  SEALS.map((s) => [s.classId, s])
);
