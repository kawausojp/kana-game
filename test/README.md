# firestore.rules 測試

遊戲本身還是單一 `index.html`，不需要 node。這個目錄只服務一件事：
**改完 `firestore.rules` 後，部署前先確認規則真的照預期在擋。**

## 跑測試

```
cd test
npm install        # 只需第一次
npm test
```

`npm test` 會起 Firestore 模擬器、跑完 26 個案例、再自己關掉。全綠才部署。

## 需要 Java

Firestore 模擬器是 Java 寫的。這台機器上的 JRE 裝在 `~/.local/jdk`（Temurin 21，
免安裝解壓縮版，沒有進系統路徑）。跑測試前先設好：

```
export JAVA_HOME="$HOME/.local/jdk/jdk-21.0.12+8-jre/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
```

要整個移除的話：`rm -rf ~/.local/jdk` 和這個目錄的 `node_modules`。

## 測了什麼

- **分數上限**：偽造 5000 分要被擋；各難度的理論最高分要能存進去
- **型別**：浮點數、超大數要被擋
- **timestamp**：客戶端自己蓋時間要被擋，只接受 `serverTimestamp()`
- **身分**：冒用他人 uid、docId 與 `uid_mode` 不符、未登入寫入，都要被擋
- **欄位**：多塞欄位、`date` 塞大字串要被擋
- **名字長度**：前端能送出的最長名字（12 個中文字、6 個 emoji）要能存；超過 20 個 UTF-16 單位要被擋
- **更新**：只能往上刷新自己的紀錄，不能改低，不能刪除
- **讀取**：單筆讀取開放；分頁查詢（limit 15）可讀；沒帶 limit 或 limit 過大的整包查詢要被擋

## 改動分數上限時

`firestore.rules` 的 `scoreCap()` 是依 `index.html` 的 `DIFF`、`QUESTION_LIMIT` 和
每題 900ms 間隔推算出來的。動到那幾個值就要回頭更新 `scoreCap()`，否則玩家會存不進分數。
