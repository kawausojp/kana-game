// firestore.rules 的行為測試。
//
// 跑法（在這個目錄下）：  npm test
// 需要 Java（Firestore 模擬器是 Java 寫的）。JAVA_HOME 見 README。
//
// 這裡驗的是「規則實際會不會擋」，不是遊戲邏輯。
// 每次改 firestore.rules 都應該重跑一次。

import { readFileSync } from 'node:fs';
import test, { before, after, beforeEach, describe } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, deleteDoc,
  collection, query, where, orderBy, limit, getDocs,
  serverTimestamp,
} from 'firebase/firestore';

const UID = 'player-abc';
const OTHER_UID = 'player-xyz';
const MODE = 'hiragana_seion';
const DOC_ID = `${UID}_${MODE}`;

let testEnv;

// 一筆合法的紀錄：hard 難度的理論最高分。
// 各測試用 override 去改單一欄位，確保每個案例只驗一件事。
function entry(override = {}) {
  return {
    uid: UID,
    name: '冒險家',
    score: 1192,
    acc: 100,
    streak: 40,
    mode: MODE,
    diff: 'hard',
    date: '2026/8/10',
    timestamp: serverTimestamp(),
    ...override,
  };
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'kana-game-test',
    firestore: {
      rules: readFileSync('../firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

after(async () => { await testEnv?.cleanup(); });

beforeEach(async () => { await testEnv.clearFirestore(); });

const asPlayer = () => testEnv.authenticatedContext(UID).firestore();
const asGuest = () => testEnv.unauthenticatedContext().firestore();

// 繞過規則直接塞資料，用來準備「已存在的紀錄」
async function seed(data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leaderboard', DOC_ID), {
      ...entry(data), timestamp: new Date(),
    });
  });
}

describe('建立紀錄', () => {
  test('合法的滿分紀錄可以寫入', async () => {
    await assertSucceeds(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry()));
  });

  test('偽造 5000 分被擋（原本的漏洞）', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 5000 })));
  });

  test('超過該難度上限的分數被擋（normal 上限 800）', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ diff: 'normal', score: 900 })));
  });

  test('normal 難度的合法分數仍可寫入', async () => {
    await assertSucceeds(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ diff: 'normal', score: 770 })));
  });

  test('浮點數分數被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 770.5 })));
  });

  test('超大浮點數被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 1e300 })));
  });

  test('連擊數超過總題數被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ streak: 500 })));
  });

  test('正確率超過 100 被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ acc: 101 })));
  });

  test('自己蓋 timestamp 被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ timestamp: Date.now() })));
  });

  test('date 塞大字串被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ date: 'x'.repeat(5000) })));
  });

  test('多塞欄位被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ junk: 'a'.repeat(100000) })));
  });

  test('冒用別人的 uid 被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', `${OTHER_UID}_${MODE}`),
      entry({ uid: OTHER_UID })));
  });

  test('docId 與 uid_mode 不符被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', 'anything'), entry()));
  });

  test('未登入不能寫入', async () => {
    await assertFails(setDoc(doc(asGuest(), 'leaderboard', DOC_ID), entry()));
  });

  test('未知的 mode 被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', `${UID}_bogus`),
      entry({ mode: 'bogus' })));
  });

  // 名字長度：rules 的 size() 算的是 UTF-16 單位，不是字數也不是位元組。
  // 前端 saveScore() 截 12 個 UTF-16 單位，下面兩個案例就是前端能送出的最長名字，必須能存。
  test('12 個中文字的名字可以存（前端上限）', async () => {
    await assertSucceeds(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ name: '一二三四五六七八九十甲乙' })));
  });

  test('6 個 emoji 的名字可以存（12 個 UTF-16 單位，前端上限）', async () => {
    await assertSucceeds(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ name: '😀'.repeat(6) })));
  });

  test('超過 20 個 UTF-16 單位的名字被擋', async () => {
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID),
      entry({ name: '😀'.repeat(11) })));
  });
});

describe('更新紀錄', () => {
  test('破自己的紀錄可以存', async () => {
    await seed({ score: 500 });
    await assertSucceeds(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 700 })));
  });

  test('把自己的分數改低被擋', async () => {
    await seed({ score: 700 });
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 500 })));
  });

  test('更新時一樣不能超過難度上限', async () => {
    await seed({ score: 500 });
    await assertFails(setDoc(doc(asPlayer(), 'leaderboard', DOC_ID), entry({ score: 5000 })));
  });

  test('不能刪除紀錄', async () => {
    await seed({ score: 500 });
    await assertFails(deleteDoc(doc(asPlayer(), 'leaderboard', DOC_ID)));
  });
});

describe('讀取', () => {
  test('任何人都能讀單筆紀錄', async () => {
    await seed({ score: 500 });
    await assertSucceeds(getDoc(doc(asGuest(), 'leaderboard', DOC_ID)));
  });

  test('前端的分頁查詢（limit 15）可以讀', async () => {
    await assertSucceeds(getDocs(query(
      collection(asGuest(), 'leaderboard'),
      where('mode', '==', MODE), orderBy('score', 'desc'), limit(15))));
  });

  test('沒帶 limit 的整包查詢被擋', async () => {
    await assertFails(getDocs(query(
      collection(asGuest(), 'leaderboard'),
      where('mode', '==', MODE), orderBy('score', 'desc'))));
  });

  test('limit 過大的查詢被擋', async () => {
    await assertFails(getDocs(query(
      collection(asGuest(), 'leaderboard'),
      where('mode', '==', MODE), orderBy('score', 'desc'), limit(500))));
  });
});
