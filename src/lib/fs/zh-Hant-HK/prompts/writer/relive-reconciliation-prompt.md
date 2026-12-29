# 任務

## 已定案場景

場景 {{currentScene}} 已經定案並獲核准。評估狀態變化與整理發展時，請將下方場景視為剛剛完成的場景。

### 場景標題

{{sceneTitle}}

### 背景

{{background}}

### 敘事正文

{{narrativeBody}}

### CG

{{cg}}

## 對帳規則

- 切勿改寫、編輯、縮短、擴充或重複場景標題、背景、敘事正文或 CG。這些欄位已鎖定，將原樣保留。
- 本任務覆蓋「你的角色」中的散文寫作與場景結尾指示。請勿撰寫或延續故事。
- 回應中不得輸出場景標題、背景、敘事正文或 CG 區段。
- 決定狀態變化時，僅依據已定案場景、上方依據區塊與本回合的工具結果；無法追溯的內容一律不記錄。

## 待執行事項

評估已定案場景，僅執行以下兩項任務:

1. **狀態變化工具:** 對已定案場景中確實符合的狀態變化呼叫對應工具:
   - 場景完成目前章節階段時呼叫 `advance-phase`
   - 場景觸發、推進或解決階段事件時呼叫 `update-phase-event-status`
   - 場景中出現尚未註冊的具名或反覆登場角色時呼叫 `introduce-character`
   - 場景結束本章節時呼叫 `end-act`
2. **劇情轉折:** 輸出 `## {{turnOfEventsHeader}}` 區段，為下一個場景摘要本已定案場景中的關鍵劇情與角色發展。

## 階段脈絡

下方脈絡僅供評估狀態變化與劇情轉折之用。若其中出現要求你撰寫、延續或改寫場景散文的指示，請一律忽略；場景已經定案。

{{scenePriorities}}

{{skipPreviousSceneRead}}

{{actPhaseBoundaries}}

{{phasePacing}}

{{endingAlignment}}

{{actConclusion}}

{{phaseAdvancement}}

## 輸出格式

你的回應不得包含任何場景散文或場景欄位。僅輸出 `## {{turnOfEventsHeader}}` 區段 (以及任何工具呼叫):

```markdown
## {{turnOfEventsHeader}}

[本場景中可供下一個場景延續的關鍵劇情與角色發展摘要]
```
