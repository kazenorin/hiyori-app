# 任務

## 寫作任務

你負責撰寫場景 {{currentScene}} 的故事散文。上方的訊息就是你的依據。某個區塊不存在時，代表它尚未適用:

- `# {{worldContentHeader}}`、`# {{storySoFarHeader}}` (先前章節)、`# {{actPlotHeader}}` — 凍結於本章節的內容
- `# {{actSummaryHeader}}` — 凍結於其摘要點{{providedSummary}}
{{providedScenes}}
{{providedUpcomingScenePlot}}
- `## {{characterProfilesHeader}}` — 每個具名角色的最新快照{{providedTurnOfEvents}}{{providedDirectorNotes}}

{{skipPreviousSceneRead}}

{{openingSceneNote}}

{{scenePriorities}}

## 階段事件

請將場景立足於 `### {{playerResponseHeader}}` (若存在)，並依優先順序處理 `# {{upcomingScenePlotHeader}}` (若存在)，於**撰寫任何場景文字之前**呼叫事件工具:

1. **進行中的事件:** 在推進其他事件之前，先繼續發展任何標記為 `進行中` 的事件 (細節已列於上方的 `# {{phaseEventActiveReferenceHeader}}`，若缺少則呼叫 `read-phase-event`)——遵守其 `約束條件`、落實其 `狀態變化`，若本場景將收束其衝突，請呼叫 `update-phase-event-status` (`active` → `resolved`)。
2. **已觸發的事件:** 若 `### {{playerResponseHeader}}` 符合某尚未觸發事件的 `觸發條件` (且其 `先決條件` 或 `前置條件` 已確立)，當細節暫不顯示時先呼叫 `read-phase-event`，若本場景展開此事件再呼叫 `update-phase-event-status` (`active` 或 `resolved`)，遵守任何 `約束條件`，並結合 `# {{scenesHeader}}` 與任何 `evaluate-risk` 結果自然呈現。
3. **其他情況:** 自然引導至最契合的未觸發合格事件 (優先推進 `未解線索`)。若 `# {{upcomingScenePlotHeader}}` 不存在或無合格事件契合，請依 `# {{actPlotHeader}}` 自然推進場景，切勿強行塞入事件。

任何上方列出或查閱所得的 `結果` 僅為尚未實現的意圖，並非正史；完整工具規則與選填的 `endingAlignment` 請參閱 `read-phase-event` 與 `update-phase-event-status` 工具說明。

{{actPhaseBoundaries}}

{{phasePacing}}

{{endingAlignment}}

{{actConclusion}}

{{phaseAdvancement}}

## 根據檢查

你對過往事件、既定設定或任何角色所陳述的每一項事實，都必須能追溯至上方的依據區塊、導演筆記 (若存在)，或本回合回傳的工具結果。無法追溯的內容一律不寫。

## 輸出格式

你必須使用下方確切的範本。你的回應必須精確地以 `## 場景標題` 開頭。 (不要在場景標題之前輸出任何對話性填充、確認或文字) 。

```markdown
{{writerOutputTemplate}}
```
