'use strict';

/*
 * 采集器注册表：游戏(game) → 该游戏的采集器列表。
 *
 * 设计目标（用户要求"先打磨架构，保证顺利接入"）：
 *   加一个新游戏 = 在本文件登记一行 + 提供一个 exports.collect() 模块，
 *   完全不用改动 collect-all.js 的合并逻辑。
 *
 * 采集器模块契约：
 *   async/sync collect(existingDocs = []) → 返回符合 schema 的文档数组
 *   - 不需要现有文档去重的采集器可忽略 existingDocs 参数；
 *   - 需要去重/覆盖检测的（readable/subtitle/official-extra）使用 existingDocs。
 *
 * crossGame: true 表示该采集器跨游戏产出（如 official-extra 同时产 gi/zzz），
 * collect-all 总会纳入它（并自动按模块去重，不会重复运行）。
 */

module.exports = {
  gi: [
    { key: 'genshindb', mod: require('./genshindb') },
    { key: 'genshintextcn', mod: require('./genshintextcn') },
    { key: 'officialnews', mod: require('./official-news') },
    { key: 'yattacorpus', mod: require('./yatta-corpus') },
    { key: 'readable', mod: require('./gi-readable'), incremental: true },
    { key: 'subtitle', mod: require('./gi-subtitle'), incremental: true },
    { key: 'officialextra', mod: require('./official-extra'), crossGame: true, incremental: true },
  ],
  zzz: [
    { key: 'zzzdata', mod: require('./zzz-data') },
    { key: 'zzznews', mod: require('./zzz-news') },
    { key: 'zzztext', mod: require('./zzz-text') },
    { key: 'zzzstory', mod: require('./zzz-story') },
  ],
  hsr: [
    // 崩坏：星穹铁道（米哈游）。结构化库(honkai-star-rail-db, 英文) + 官方资讯流(bbs-api gids=6, 中文)
    { key: 'hsrdata', mod: require('./hsr-data') },
    { key: 'hsrnews', mod: require('./hsr-news') },
  ],
  ark: [
    // 明日方舟（鹰角）。PRTS wiki 干员档案（唯一本环境可达且有实质语料的源）
    { key: 'arkdata', mod: require('./ark-data') },
  ],
  ww: [
    // 阶段二接入鸣潮（库洛游戏，非米哈游，不能用米游社 bbs-api；主数据源 WutheringData 解包仓库）
    { key: 'wwdata', mod: require('./ww-data') },
  ],
};
