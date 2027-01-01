// Keys worth keeping for what is behind the door, not for a quest. Put together from several published key guides
// (January 2027); anything that sells for a lot is added from the daily prices.
const MARKED = {
  '5780cf7f2459777de4559322': 'Customs, marked room in the dorms',
  '5d80c60f86f77440373c4ece': 'Reserve, marked room', '5d80c62a86f7744036212b3f': 'Reserve, marked room', '5ede7a8229445733cb4c18e2': 'Reserve, marked room',
  '63a3a93f8a56922e82001f5d': 'Streets, marked room in the abandoned factory', '64ccc25f95763a1ae376e447': 'Streets, marked room at Chekannaya 13', '64d4b23dc1b37504b41ac2b6': 'Streets, marked room at Klimov 16A',
  '62987dfc402c7f69bf010923': 'Lighthouse, marked room in the substation',
};
const LOOT = {
  '5780d0532459777a5108b9a2': 'Customs, PC blocks and a safe', '5780cf942459777df90dcb72': 'Customs, safe', '59148c8a86f774197930e983': 'Customs, safe', '59136e1e86f774432f15d133': 'Customs, safe', '59387a4986f77401cc236e62': 'Customs, PC and a safe',
  '5d8e0e0e86f774321140eb56': 'Reserve, safes, intelligence and weapon boxes', '5d9f1fa686f774726974a992': 'Reserve, tank parts and military items', '5d80c78786f774403a401e3e': 'Reserve, electronics', '5d80ccdd86f77474f7575e02': 'Reserve, weapon boxes',
  '5d80cb3886f77440556dbf09': 'Reserve, supply crates', '5d95d6fa86f77424484aa5e9': 'Reserve, supply crates', '5d80c6fc86f774403a401e3c': 'Reserve, tech loot', '5d80c88d86f77440556dbf07': 'Reserve, military parts', '5ede7b0c6d23e5473e6e8c66': 'Reserve, military tech and intelligence', '68e9654d72488961110dbf69': 'Reserve, military tech and valuables',
  '5ad5d7d286f77450166e0a89': 'Interchange, weapon shop (the inner key is needed too)', '5addaffe86f77470b455f900': 'Interchange, weapon shop (the outer key is needed too)', '5ad5db3786f7743568421cce': 'Interchange, rare medical loot', '5e42c71586f7747f245e1343': 'Interchange, medical loot', '5ad5d64486f774079b080af8': 'Interchange, medical loot', '5e42c81886f7742a01529f57': 'Interchange, saferoom with valuables', '5e42c83786f7742a021fdf3c': 'Interchange, attachments and weapon boxes',
  '5eff09cd30a7dc22fd1ddfed': 'Shoreline resort, PC and rare medical loot', '5d8e15b686f774445103b190': 'Shoreline, weapon boxes and intelligence', '5a0ea64786f7741707720468': 'Shoreline resort, rare medical loot and electronics', '5a144bdb86f7741d374bbde0': 'Shoreline resort, possible Labs keycard', '5a13f24186f77410e57c5626': 'Shoreline resort, valuables and weapons', '5a145d4786f7744cbb6f4a12': 'Shoreline resort, rare medical loot and PC', '5a0eec9686f77402ac5c39f2': 'Shoreline resort, valuables', '5a0eee1486f77402aa773226': 'Shoreline resort, rare medical loot and electronics',
  '5a0dc45586f7742f6b0b73e3': 'Shoreline resort, rare medical loot, possible Labs keycard', '5a0dc95c86f77452440fc675': 'Shoreline resort, possible Labs keycards', '5a144dfd86f77445cb5a0982': 'Shoreline resort, rare medical loot, possible Labs keycard', '5a0ee30786f774023b6ee08f': 'Shoreline resort, weapon boxes, rare medical loot', '5a1452ee86f7746f33111763': 'Shoreline resort, weapons, possible Labs keycard', '5a13ef7e86f7741290491063': 'Shoreline resort, PCs and rare medical loot', '5a13f46386f7741dd7384b04': 'Shoreline resort, possible Labs keycard',
  '61aa5b7db225ac1ead7957c1': 'Lighthouse, safe', '61aa5ba8018e9821b7368da9': 'Lighthouse, safe', '61aa5b518f5e7a39b41416e2': 'Lighthouse, valuables', '61a64492ba05ef10d62adcc1': 'Lighthouse, Rogue base', '61aa81fcb225ac1ead7957c3': 'Lighthouse, Rogue base', '62987da96188c076bc0d8c51': 'Lighthouse, medical loot and electronics', '62987c658081af308d7558c6': 'Lighthouse, PC and intelligence',
  '63a39c7964283b5e9c56b280': 'Streets, PC blocks and a safe', '63a399193901f439517cafb6': 'Streets, car dealership', '63a397d3af870e651d58e65b': 'Streets, car dealership', '64ccc1fe088064307e14a6f7': 'Streets, PC and valuables', '64ccc2111779ad6ba200a139': 'Streets, bank', '63a71e922b25f7513905ca20': 'Streets, valuables', '63a71e86b7f4570d3a293169': 'Streets, PC and electronics', '63a71e781031ac76fe773c7d': 'Streets, valuables', '64ccc1d4a0f13c24561edf27': 'Streets, valuables', '64ccc1ec1779ad6ba200a137': 'Streets, valuables', '64ccc1f4ff54fb38131acf27': 'Streets, valuables',
  '63a39667c9b3aa4b61683e98': 'Streets, PCs', '63a71ed21031ac76fe773c7f': 'Streets, PCs and a safe', '6582dbe43a2e5248357dbe9a': 'Streets, PC and medical loot', '6582dbf0b8d7830efc45016f': 'Streets, valuables and armour', '63a39fc0af870e651d58e6ae': 'Streets',
  '5c1d0efb86f7744baf2e7b7b': 'Labs, red keycard', '5c1d0c5f86f7744bb2683cf0': 'Labs, blue keycard', '5c1d0dc586f7744baf2e7b79': 'Labs, green keycard', '5c1e495a86f7743109743dfb': 'Labs, violet keycard', '5c1d0f4986f7744bb01837fa': 'Labs, black keycard', '5c1d0d6d86f7744bb2683e1f': 'Labs, yellow keycard', '5c1f79a086f7746ed066fb8f': 'Labs, arsenal', '5c1e2a1e86f77431ea0ea84c': "Labs, manager's office", '5c1e2d1f86f77431e9280bee': 'Labs, weapon testing area',
  '5d08d21286f774736e7c94c3': "Woods, Shturman's stash", '6761a6ccd9bbb27ad703c48a': 'Woods, valuables and weapon boxes', '66acd6702b17692df20144c0': 'Factory, TerraGroup storage room',
};
export const RICH = 300000; // roubles on the flea market

// Why a key is valuable, or null. item.price holds the last average flea price per game mode, for keys only.
export function lootKey(item, mode) {
  const price = item.price?.[mode] ?? item.price?.regular ?? 0, where = MARKED[item.id] ?? LOOT[item.id];
  if (!where && !(price >= RICH)) return null;
  return { marked: !!MARKED[item.id], where: where ?? 'Sells for a lot', price };
}
export const ids = () => [...Object.keys(MARKED), ...Object.keys(LOOT)];
