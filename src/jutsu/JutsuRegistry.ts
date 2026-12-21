import type { JutsuDefinition, JutsuId, SealDifficultyMode, SealKey } from '../types';

export const JUTSUS: JutsuDefinition[] = [
  {
    id: 'katon_gokakyu',
    element: 'fire',
    name: '火遁 · 豪火球之术',
    jpName: 'Katon: Gōkakyū no Jutsu',
    subtitle: '凝聚查克拉化作炽烈巨型火球轰击前方',
    quickSeals: ['snake', 'horse', 'tiger'],
    standardSeals: ['snake', 'ram', 'monkey', 'boar', 'horse', 'tiger'],
    accentHex: 0xff6224,
    accentCss: '#ff6a2b',
    glowCss: 'rgba(255, 106, 43, 0.45)'
  },
  {
    id: 'katon_hosenka',
    element: 'fire',
    name: '火遁 · 凤仙花之术',
    jpName: 'Katon: Hōsenka no Jutsu',
    subtitle: '连续喷射多枚炽热火弹散射轰炸目标',
    quickSeals: ['rat', 'tiger', 'hare'],
    standardSeals: ['rat', 'tiger', 'dog', 'ox', 'hare', 'tiger'],
    accentHex: 0xff8f33,
    accentCss: '#ff9636',
    glowCss: 'rgba(255, 150, 54, 0.45)'
  },
  {
    id: 'katon_ryuka',
    element: 'fire',
    name: '火遁 · 龙火之术',
    jpName: 'Katon: Ryūka no Jutsu',
    subtitle: '释放高速盘旋突进的烈焰火龙贯穿训练场',
    quickSeals: ['snake', 'dragon', 'tiger'],
    standardSeals: ['snake', 'dragon', 'hare', 'tiger'],
    accentHex: 0xff3c1f,
    accentCss: '#ff4226',
    glowCss: 'rgba(255, 66, 38, 0.45)'
  },
  {
    id: 'suiton_mizurappa',
    element: 'water',
    name: '水遁 · 水乱波之术',
    jpName: 'Suiton: Mizurappa',
    subtitle: '喷射高压急流冲击波横扫木桩阵地',
    quickSeals: ['dragon', 'tiger', 'hare'],
    standardSeals: ['dragon', 'tiger', 'hare'],
    accentHex: 0x35d0ff,
    accentCss: '#38d2ff',
    glowCss: 'rgba(56, 210, 255, 0.45)'
  },
  {
    id: 'suiton_suikodan',
    element: 'water',
    name: '水遁 · 水鲛弹之术',
    jpName: 'Suiton: Suikōdan no Jutsu',
    subtitle: '以水流凝聚巨型水鲨鱼猛烈撕咬爆破',
    quickSeals: ['tiger', 'dragon', 'ram'],
    standardSeals: ['tiger', 'ox', 'dragon', 'hare', 'bird', 'dragon', 'ram'],
    accentHex: 0x1ea8ff,
    accentCss: '#29b0ff',
    glowCss: 'rgba(41, 176, 255, 0.45)'
  },
  {
    id: 'suiton_suiryudan',
    element: 'water',
    name: '水遁 · 水龙弹之术',
    jpName: 'Suiton: Suiryūdan no Jutsu',
    subtitle: '自峡谷河道唤起巨型水龙盘旋俯冲坠击',
    quickSeals: ['ox', 'monkey', 'mizunoe'],
    standardSeals: ['ox', 'monkey', 'hare', 'rat', 'boar', 'bird', 'mizunoe'],
    accentHex: 0x008cff,
    accentCss: '#1b96ff',
    glowCss: 'rgba(27, 150, 255, 0.45)'
  }
];

export const JUTSU_BY_ID: Record<JutsuId, JutsuDefinition> = Object.fromEntries(
  JUTSUS.map((j) => [j.id, j])
) as Record<JutsuId, JutsuDefinition>;

export function getJutsuSeals(j: JutsuDefinition, mode: SealDifficultyMode): SealKey[] {
  return mode === 'quick' ? j.quickSeals : j.standardSeals;
}
