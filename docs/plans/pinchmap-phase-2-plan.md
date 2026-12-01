# План: Pinchmap — фаза 2 (богатые ноды)

> Спек: [docs/specs/pinchmap-phase-2-spec.md](../specs/pinchmap-phase-2-spec.md) (подтверждён 2026-12-01). Контекст: `.claude/bee-context.local.md`, HEAD `2e3151ef1c6e343a8bd794a5243fd635b8ec6329`.
> Process tier: full. Риск: MODERATE. Высокорисковые поверхности (auth, authorization, payment, security, migrations): не затронуты, **ни один срез не помечен floor**.
> Распределение тиров сборщика: 2 best · 3 excellent · 0 fast. Причина: Slice 18 и Slice 21 содержат гонки (устаревший рендер, асинхронная вставка с проверкой «карта не сменилась») и риск порчи заметок; остальные срезы следуют готовым шаблонам кода.
> Документы пишем по-русски, код и комментарии по-английски (CLAUDE.md). Ручные проверки `[вручную]` пользователь пропускает: срез готов, когда прошли все его `[unit: …]`, `npm run lint`, `npm test`, `npm run build`.

## Глобальный заголовок

**Стиль и направление зависимостей.** Чистое ядро плюс координаторы с внедряемыми зависимостями, как в фазе 1. Границы (`.claude/BOUNDARIES.md`, ESLint): `model` ← `render`, `editor`; `editor` ← `render`; `obsidian` ← всё. Импорт соседнего модуля только через его `index.ts`. Пакет `obsidian` импортирует только `obsidian/`. Новых модулей нет, `eslint.config.mjs` и `BOUNDARIES.md` не меняются. Чистые помощники в `obsidian/` живут в файлах без импорта `obsidian` (как `autosave.ts`).

**Решение архитектурного шага: где живёт разбор ссылок.** `src/model/nodeLinks.ts` (чистые функции, без зависимостей), экспорт через `model/index.ts`. Оттуда его берут `render/` (иконка), `editor/` (бабл) и `obsidian/` (замена встраиваний). Принятые общие имена:

```ts
// model/nodeLinks.ts
export type NodeLink =
  | { kind: "wiki"; target: string; label: string }     // target = note + "#heading" | "#^block" (no alias)
  | { kind: "external"; url: string; label: string };   // only allowed schemes: http, https, mailto, obsidian, tel (0.2.5)
export interface NodeEmbed { start: number; end: number; syntax: "wiki" | "markdown"; target: string; alias?: string }
export function linksOf(text: string): NodeLink[];      // text order; skips embeds, code spans, fenced code
export function embedsOf(text: string): NodeEmbed[];    // same scanner; ranges index into `text`
export function isOpenableUrl(url: string): boolean;    // allowlist since 0.2.5: http:, https:, mailto:, obsidian:, tel: (case-insensitive, trimmed)

// model/imageFiles.ts
export const IMAGE_EXTENSIONS: readonly ["avif","bmp","gif","jpeg","jpg","png","svg","webp"];
export function isImageFileName(name: string): boolean;                       // by extension, case-insensitive
export function imageExtensionOf(file: { name: string; type: string }): string | null; // name extension first, else MIME map (image/png→png, image/jpeg→jpg, …)
```

**Общие контракты между срезами** (имена фиксируются здесь, срезы их наследуют):

```ts
// render/ (exported via render/index.ts)
export type RenderNodeContent = (el: HTMLElement, text: string, key: string) => Promise<void>; // key = node id; lets obsidian/ release per-node components
// MapRendererOptions additions: renderNodeContent?: RenderNodeContent; onContentChanged?: () => void;

// editor/ — MapHost additions (all OPTIONAL so existing fake hosts and tests keep working)
openLink?(link: NodeLink): void;
saveAttachment?(file: AttachmentFile): Promise<string>;            // → link text per Obsidian settings (starts with "!")
pickVaultImage?(): Promise<string | null>;                          // → link text or null
pickDeviceImage?(): Promise<AttachmentFile | null>;
export interface AttachmentFile { name: string | null; extension: string; data: ArrayBuffer }  // name null → host generates "Pasted image YYYYMMDDHHmmss.<ext>"
```

**Лексикон** (наследуем из контекста): `MapEditor`, `MapHost`, `MapEditorOptions`, `NodeEdits.applyEdit`, `TextEditing`, `beginTextEdit`, `NodeMenu`/`nodeMenuItems`/`NodeMenuLabels`/`NodeMenuActions`, `MenuItem`, `MapRenderer`, `dirtyIds`, `syncContent`/`measure`/`place`, `scheduleFrame`, `canonicalNodeText`, `setNodeText`, `buildMindMap`, `createDoneBar` (образец фабрики `createXxx(doc, …) → {show, hide, destroy}`), `BranchTransfer` (образец асинхронной операции с проверкой). Новые имена: `NodeContentView`, `NodeLink`, `linksOf`, `LinkBubble`, `LinkBubbleController`, `ImageInsertion`, `AttachmentFile`, `mapEpoch`.

**Версии и файлы релиза.** Каждый срез повышает версию в `package.json`, `manifest.json`, `versions.json`: Slice 18 → 0.2.0, 19 → 0.2.1, 20 → 0.2.2, 21 → 0.2.3, 22 → 0.2.4. Slice 21 (первый вызов `getAvailablePathForAttachment`, доступен с Obsidian 1.5.7) поднимает `minAppVersion` в `manifest.json` до `1.5.7`; запись в `versions.json` для 0.2.3 и следующих — `"1.5.7"`. README (таблица возможностей) и `docs/manual-testing.md` дополняются по мере срезов.

**Разрешённые технические неизвестные** (проверено по `node_modules/obsidian/obsidian.d.ts`, версия типов 1.14.4):

- `MarkdownRenderer.render(app, markdown, el, sourcePath, component): Promise<void>` — статический метод, использовать его, не `renderMarkdown`.
- `app.fileManager.getAvailablePathForAttachment(filename, sourcePath?): Promise<string>` — сам создаёт папку и подбирает свободное имя (с 1.5.7).
- `app.vault.createBinary(path, data): Promise<TFile>` — бросает ошибку, если файл есть: существующий файл не перезаписывается, ошибка уходит в уведомление.
- `app.fileManager.generateMarkdownLink(file, sourcePath, subpath?, alias?)` — ссылка по настройкам Obsidian. Чтобы не зависеть от того, ставит ли он `!` для вложений, помощник всегда проверяет: у ссылки на не-Markdown файл должен быть префикс `!`; если его нет, добавить.
- `app.workspace.openLinkText(linktext, sourcePath, newLeaf)` — открывает заметку и создаёт её, если такой нет (поведение клика по неразрешённой ссылке в Obsidian); `newLeaf = "tab"` — новая вкладка.
- Внешние ссылки: `window.open(url, "_blank")` (Obsidian на настольных и мобильных открывает системный браузер).
- `FuzzySuggestModal<T>` для окна поиска картинок. `onClose` вызывается до `onChooseItem`, поэтому «закрыто без выбора» разрешается через `window.setTimeout(…, 0)`, а `resolve` идемпотентен.
- Иконка ссылки: inline SVG (lucide `link`): пути `M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71` и `M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71`, `stroke="currentColor"`, `fill="none"`, `stroke-width="2"`, 24×24.
- Вставка из буфера: картинка из буфера обрабатывается, только если в `clipboardData` есть файлы-картинки и **нет** непустого `text/plain` (скриншот и «Фото» дают только картинку; копирование картинки из веб-страницы даёт и текст — тогда работает обычная вставка текста).

---

## Slice 18: Оформленный текст ноды (walking skeleton) — тир сборщика: **best**

**ACs:** все критерии Slice 18 спека (`docs/specs/pinchmap-phase-2-spec.md`, раздел «Slice 18»).

**Design intent.** Отрисовка содержимого ноды переходит из `MapRenderer` в маленький класс `NodeContentView`, который владеет состоянием рендера каждой ноды (что показано, какой токен актуален) и больше ничего не знает об Obsidian. `MapRenderer` остаётся единственным, кто знает про DOM ноды и `dirtyIds`. Без функции рендера поведение побайтно как в фазе 1.

**Structure.**
- `render/nodeContentView.ts` (новый):
  - `class NodeContentView` — `constructor(options: { render?: RenderNodeContent; onSettled: (id: NodeId) => void })`.
  - `show(textElement: HTMLElement, id: NodeId, text: string): boolean` — вернуть `true`, если DOM изменился синхронно (тогда нода помечается на перемер).
  - `showPlain(textElement: HTMLElement, id: NodeId, displayed: string): boolean` — для режима ввода: сырой текст, сбрасывает ожидающий рендер.
  - `imageSettled(id: NodeId): void` — вызывается из слушателя `load` (Slice 20 использует тот же вход).
  - `forget(id: NodeId): void` — при удалении ноды.
  - Внутри: `Map<NodeId, { text: string; mode: "pending" | "rich" | "plain" | "editing"; token: number }>`.
- `render/mapRenderer.ts` (правка):
  - `MapRendererOptions` получает `renderNodeContent?: RenderNodeContent` и `onContentChanged?: () => void`.
  - Элемент текста — `div.pinchmap-node-text` вместо `span` (всё ещё первый ребёнок).
  - `syncNodeElement` вызывает `NodeContentView.show` / `showPlain`; при `true` добавляет id в `dirtyIds`.
  - `onSettled(id)` → `dirtyIds.add(id)` + `onContentChanged?.()`.
  - Слушатели на текстовом элементе, один раз при создании ноды: `click` и `auxclick` → `preventDefault()` + `stopPropagation()`; `load` (capture) → `imageSettled`.
  - Удаление элемента ноды вызывает `forget`.
- `render/index.ts`: экспорт `RenderNodeContent`.
- `editor/mapEditor.ts`: `MapEditorOptions.renderNodeContent?`, передача в `new MapRenderer(container, { labels, renderNodeContent, onContentChanged: () => this.scheduleFrame() })`.
- `obsidian/nodeContentRenderer.ts` (новый, импортирует `obsidian`): `createNodeContentRenderer(deps: { app: App; owner: Component; sourcePath: () => string }): { render: RenderNodeContent; dispose(): void }`. На ключ (`key`) хранится один `Component`; новый рендер того же ключа выгружает предыдущий; `dispose` выгружает все. Компоненты добавляются в `owner` через `addChild`.
- `obsidian/mapView.ts`: создание рендерера, передача `render` в `MapEditor`, вызов `dispose()` при закрытии вида. Новые аргументы группируются в локальном помощнике, а не раздувают литерал опций.
- `styles.css`: правила для `.pinchmap-node-text` как блока; `.pinchmap-node-content` (контейнер отрендеренного содержимого, класс `markdown-rendered`) — `white-space: normal`, нулевые верхний отступ у первого и нижний у последнего ребёнка, абзацы без внешних отступов, перенос длинных слов (`overflow-wrap: anywhere`).
- Версия 0.2.0; README и `docs/manual-testing.md`.

**Collaborators.** `NodeContentView` ← `MapRenderer` ← `MapEditor` (передаёт функцию) ← `MapView` (создаёт функцию из `MarkdownRenderer.render`). Направление: `render/` ничего не знает про `obsidian`.

**Control flow.**
1. `show(id, text)`: состояние для `id` уже есть с тем же `text` и режимом `pending`/`rich`/`plain-failed` → ничего не делать, вернуть `false`.
2. Иначе: токен++, сразу показать обычный текст (`textContent = text`, если отличается — нода никогда не измеряется пустой), записать `pending`, запустить рендер в **отдельный отсоединённый** контейнер `div.pinchmap-node-content`.
3. По завершению: если токен устарел или режим уже `editing` — выбросить результат. Иначе `replaceChildren(контейнер.childNodes)`, режим `rich`, вызвать `onSettled(id)`.
4. По ошибке: актуальный токен → оставить обычный текст, режим `plain-failed` (не повторять каждый кадр); устаревший → игнорировать.
5. `showPlain` (ввод): токен++, режим `editing`, `textContent = displayed` при отличии.
6. После выхода из ввода текст ноды тот же, но режим `editing` ≠ `rich` → `show` рендерит заново.
7. Без `render`: `show` только сравнивает и пишет `textContent`, как раньше.

**Test strategy.**
- Новый `render/nodeContentView.test.ts` (happy-dom, управляемые `Promise`): повторный `show` с тем же текстом не вызывает рендер (`[unit: render/]`); устаревший результат не перезаписывает новый; ошибка → обычный текст, повторного рендера нет; `showPlain` отменяет ожидающий рендер; без функции — поведение фазы 1; `onSettled` вызывается один раз на успешный рендер.
- Новый `render/mapRendererContent.test.ts`: интеграция с `MapRenderer`: выделение, сдвиг, свёртывание, смена цвета и правка другой ноды не вызывают рендер (счётчик вызовов фейка); после `onSettled` нода перемеряется (стабы `offsetWidth/offsetHeight`) и `computeLayout` даёт непересекающиеся габариты соседей; `click` и `auxclick` внутри ноды: `defaultPrevented === true` и событие не доходит до слушателя на `container`; после выхода из ввода содержимое снова оформленное.
- Существующий `mapRendererEditing.test.ts` остаётся без изменения утверждений; допустима только правка селектора `span` → `div`, если он есть.
- Новый `editor/mapEditorRichContent.test.ts` (шаблон `mapEditorNodeMenu.test.ts`): тап по `a` внутри ноды выделяет ноду; ввод по двойному тапу показывает textarea с сырым Markdown.
- `format/`: новая golden-фикстура `format/__fixtures__/phase2-rich-text.md` (вики-ссылки с псевдонимом, заголовком `#` и блоком `#^`, внешние ссылки, голые URL, теги, `![[…]]` и `![](…)`, код в тексте нод, многострочная нода с `^id` в конце первой строки) и тест «читать → записать = тот же файл байт в байт» рядом с `roundTrip.test.ts`.
- `obsidian/nodeContentRenderer.test.ts` (с `vi.mock("obsidian")`): один компонент на ключ, новый рендер выгружает прежний, `dispose` выгружает все, `sourcePath` берётся в момент вызова.

**Standards to honor.** `clean-code: SRP` (содержимое отдельно от раскладки), `clean-code: naming` (имена из лексикона), `architecture-patterns: dependency direction` (render не знает obsidian), `tdd-practices: behavior-based naming`, `tdd-practices: test independence`.

**Quality checks.**
- В `render/` нет импорта `obsidian`; `npm run lint` чист.
- Без `renderNodeContent` `mapRendererEditing.test.ts` проходит без правки утверждений.
- `MapRenderer.syncNodeElement` не сравнивает `textContent` отрендеренного HTML с исходным текстом.
- Отрендеренный результат применяется только если токен ноды актуален; во время ввода рендер не запускается.
- Каждое завершение рендера ведёт к `dirtyIds` и `onContentChanged`.
- `format/` не изменён, кроме новой фикстуры и теста.
- Версия 0.2.0 во всех трёх файлах.

---

## Slice 19: Иконка ссылки и бабл «Открыть ссылку» — тир сборщика: **excellent**

**ACs:** все критерии Slice 19 спека.

**Design intent.** Чистый разбор ссылок в `model/`, иконка в `render/`, бабл как отдельный контроллер в `editor/`, открытие — через необязательный метод хоста. Состояние бабла живёт в одном месте (`LinkBubbleController`), `handleIntent` лишь вызывает его.

**Structure.**
- `model/nodeLinks.ts`, `model/index.ts`: `NodeLink`, `linksOf`, `embedsOf`, `isOpenableUrl` (сигнатуры в глобальном заголовке; `embedsOf` нужен Slice 20, но сканер общий, поэтому пишется сразу).
- `render/linkIcon.ts`: `createLinkIcon(doc: Document): SVGElement`.
- `render/mapRenderer.ts`: у ноды с ссылками в обычном режиме — класс `has-link` и элемент `span.pinchmap-link-icon` (сразу после текстового элемента, `aria-hidden`, `pointer-events: none`, абсолютно в правом верхнем углу **вне** потока, поэтому размер ноды не меняется); при вводе иконка скрыта. Наличие ссылок считается только при смене текста ноды (кэш `Map<NodeId, {text, hasLinks}>`).
- `editor/linkBubble.ts`: `createLinkBubble(doc: Document, container: HTMLElement, labels: LinkBubbleLabels): LinkBubble`, где `LinkBubble { show(anchor: HTMLElement, links: NodeLink[], onOpen: (link: NodeLink) => void): void; hide(): void; isOpen(): boolean; destroy(): void }` и `LinkBubbleLabels { open: string }`. DOM: `div.pinchmap-link-bubble` как последний ребёнок `container` (после канваса, чтобы Tab с канваса попадал на бабл), `position: fixed`, кнопки `button.pinchmap-link-bubble-button`. Одна ссылка — текст кнопки `labels.open`; несколько — текст кнопки `link.label`, `aria-label` = `${labels.open}: ${link.label}`. С 0.2.5 у каждой кнопки `title` = цель ссылки (цель вики-ссылки или адрес), и она же входит в `aria-label`. Escape внутри бабла закрывает его и возвращает фокус на канвас (колбэк).
- `editor/linkBubbleController.ts`: `class LinkBubbleController`, `constructor(deps: { bubble: LinkBubble; getMap: () => MindMap; getNodeElement: (id: NodeId) => HTMLElement | null; openLink: (link: NodeLink) => void; focusCanvas: () => void })`; методы `onNodeTap(nodeId: NodeId | null, isAdditive: boolean): void`, `close(): void`, `sync(map: MindMap): void` (закрывает, если карта — другой экземпляр, чем при открытии), `destroy(): void`.
- `editor/mapEditor.ts` и `mapEditorOptions`: создание контроллера; в `handleIntent` **в самом начале**, до обработки камеры, `close()` для любого интента, кроме `tap`; в `case "tap"` после `handleTap` — `onNodeTap(...)` (для нода-цели и не-аддитивного тапа; для остальных целей и холста — `close()`); в `renderFrame` — `sync(displayMap)`. `handleDoubleTap` вызывает `handleTap`, но не `onNodeTap`.
- `editor/index.ts`: экспорт новых типов (`LinkBubbleLabels`), `MapHost.openLink?`.
- `obsidian/openNodeLink.ts` (чистый, без `obsidian`): `openNodeLink(link: NodeLink, deps: { openLinkText: (target: string, sourcePath: string, newLeaf: "tab") => void; openExternal: (url: string) => void; sourcePath: string }): void` — для `wiki` вызывает `openLinkText(link.target, sourcePath, "tab")`; для `external` повторно проверяет `isOpenableUrl` и вызывает `openExternal`.
- `obsidian/mapView.ts`: `host.openLink = link => openNodeLink(link, { openLinkText: (…) => void this.app.workspace.openLinkText(…), openExternal: url => window.open(url, "_blank"), sourcePath: this.file?.path ?? "" })`; подпись `open` из `i18n` (`linkBubbleOpen`: en «Open link», ru «Открыть ссылку»).
- `styles.css`: иконка (`color: var(--text-muted)`, круг `var(--background-secondary)`, 16 px); бабл (`var(--background-secondary)`, `var(--background-modifier-border)`, `var(--radius-m)`, `z-index: var(--layer-popover)`), кнопки не меньше 44×44, видимый фокус `:focus-visible` (`var(--interactive-accent)`), многоссылочные кнопки с обрезкой по `text-overflow: ellipsis`.
- Версия 0.2.1; README и `docs/manual-testing.md`.

**Collaborators.** `model/nodeLinks` ← `render/` и `editor/`; `LinkBubbleController` ← `MapEditor`; `openLink` приходит от `MapHost`.

**Control flow.**
- `linksOf`: идти по строкам; строки внутри огороженных блоков кода (```` ``` ```` или `~~~`) пропускать; в остальных строках пропускать встроенный код (обратные кавычки равной длины); токены: встраивания `![[…]]` и `![…](…)` поглощаются целиком (внутри них ссылок нет); `[[цель|псевдоним]]` → `wiki` (цель — часть до `|`, пустая цель не считается ссылкой); `[текст](адрес)` с угловыми скобками вокруг адреса допускается; адрес со схемой → `external`, если `isOpenableUrl`; адрес без схемы → `wiki` с целью = адрес после `decodeURI`; голый `http(s)://…` вне уже разобранных токенов, без хвостовой пунктуации `.,;:!?` и без непарной `)`. Результат в порядке текста.
- `onNodeTap`: не аддитивный тап по ноде, в тексте которой `linksOf` непуст → показать бабл у элемента ноды (под нодой, по центру, ограничить `visibleArea`/окном); иначе закрыть.
- Закрытие бабла: любой интент кроме `tap` (камера, ввод, двойной тап, долгое нажатие, контекстное меню, рамка, перетаскивание, Shift/Cmd+клик, стрелки, Esc), тап мимо ноды со ссылками, смена экземпляра карты в `renderFrame`.

**Test strategy.**
- Новый `model/nodeLinks.test.ts` (по образцу `nodeText.test.ts`, таблицы): все критерии разбора (встраивания, код, блоки кода, схемы `javascript:`/`data:`/`vbscript:` в любом регистре, псевдоним, заголовок, блок, угловые скобки, хвостовая пунктуация, порядок).
- Новый `render/mapRendererLinkIcon.test.ts` (happy-dom): иконка есть у ноды со ссылкой и нет у ноды без; нет при вводе; размер/`dirtyIds` не меняются от появления иконки.
- Новый `editor/linkBubble.test.ts` (DOM): одна ссылка — одна кнопка с `labels.open`; несколько — кнопка на каждую с текстом ссылки; Enter по кнопке вызывает `onOpen`; Escape закрывает и возвращает фокус.
- Новый `editor/mapEditorLinkBubble.test.ts` (шаблон `mapEditorNodeMenu.test.ts`): сценарии открытия и закрытия по всем критериям (тап открывает; пустое место, другая нода, Esc, pan, зум, начало ввода, правка, undo, перезагрузка карты закрывают; двойной тап открывает ввод и бабла нет; долгое нажатие, правая кнопка, перетаскивание, Shift/Cmd+клик, рамка бабл не показывают).
- Новый `obsidian/openNodeLink.test.ts`: `wiki` → `openLinkText` с `"tab"`; `external` → `openExternal`; небезопасная схема не открывается.

**Standards to honor.** `clean-code: SRP`, `clean-code: error handling` (небезопасные адреса отсекаются в модели, а не только в UI), `architecture-patterns: dependency direction`, `ai-ergonomics: explicitness`, `tdd-practices: behavior-based naming`.

**Quality checks.**
- Адреса со схемами `javascript:`, `data:`, `vbscript:` не попадают в результат `linksOf` и не доходят до `openExternal`.
- Бабл вставляется вне канваса и не получает `data-pinchmap-hit`; тап по нему не сбрасывает выделение.
- `handleIntent` не растёт ветвлением: вся логика бабла в `LinkBubbleController`.
- Ни один из срезов не импортирует `obsidian` вне `obsidian/`; `openNodeLink.ts` его не импортирует.
- Все новые подписи есть в `en` и `ru` в `i18n.ts`.
- Версия 0.2.1 во всех трёх файлах.

---

## Slice 20: Картинки из хранилища в нодах — тир сборщика: **excellent**

**ACs:** все критерии Slice 20 спека.

**Design intent.** Картинки рисует рендер Obsidian; задача среза — не дать им сломать раскладку и жесты и показать встраивания не-картинок ссылкой. Новой логики хранения нет.

**Structure.**
- `model/imageFiles.ts`, экспорт в `model/index.ts` (сигнатуры в заголовке).
- `obsidian/embedsAsLinks.ts` (чистый): `nonImageEmbedsAsLinks(text: string): string` — по `embedsOf(text)` для встраиваний, у которых `isImageFileName(target)` ложно, заменяет `![[X|a]]` на `[[X|a]]`, а `![alt](path)` на `[alt](path)` (пустое `alt` → имя файла из `path`); изменения применяются с конца текста, чтобы индексы не сдвигались; остальной текст не трогается.
- `obsidian/nodeContentRenderer.ts` (из Slice 18): перед `MarkdownRenderer.render` текст проходит через `nonImageEmbedsAsLinks`.
- `render/mapRenderer.ts`: слушатели на текстовом элементе (создаются один раз вместе с `load` из Slice 18): `error` (capture) для `IMG` — заменить `img` на `span.pinchmap-image-missing` с именем файла (`img.closest(".internal-embed")?.getAttribute("src") ?? img.getAttribute("alt") ?? ""`) и вызвать `imageSettled(id)`; `dragstart` → `preventDefault()`.
- `render/nodeContentView.ts`: `imageSettled(id)` уже существует (Slice 18).
- `styles.css`: `.pinchmap-node-content img` — `max-width: 100%`, `max-height: 200px`, `width: auto`, `height: auto`, `display: block`, `pointer-events: none`, `-webkit-user-drag: none`, `-webkit-touch-callout: none`, `user-select: none`; `.pinchmap-node-content .internal-embed` — `max-width: 100%`; `.pinchmap-image-missing` — цвет `var(--text-muted)`.
- Версия 0.2.2; README и `docs/manual-testing.md`.

**Collaborators.** `obsidian/embedsAsLinks` ← `model/embedsOf`; `render/` ничего не знает про Obsidian (по-прежнему только `RenderNodeContent`).

**Control flow.**
- `nonImageEmbedsAsLinks`: получить список встраиваний → для каждого не-картинки построить замену → применить в обратном порядке → вернуть строку. Встраивания внутри кода не возвращаются из `embedsOf`, поэтому остаются как есть.
- Загрузка и ошибка картинки: `load`/`error` не всплывают, поэтому слушаются в фазе capture на текстовом элементе; оба пути заканчиваются `imageSettled(id)` → `dirtyIds` + `onContentChanged` → перемер и раскладка.

**Test strategy.**
- Новый `model/imageFiles.test.ts`: расширения, регистр, MIME-карта, `null` для не-картинок.
- Расширить `model/nodeLinks.test.ts`: `embedsOf` (диапазоны, вики и Markdown, размер `|100`, код пропускается).
- Новый `obsidian/embedsAsLinks.test.ts`: заметка, pdf, картинка остаётся, встраивание в коде остаётся, несколько встраиваний в одной строке, пустое `alt`.
- Новый `render/mapRendererImages.test.ts`: `load` внутри ноды после первого рендера → нода помечена, `onContentChanged` вызван, перемер, `computeLayout` без пересечений соседей (`[unit: render/]`); `error` на `img` → `span.pinchmap-image-missing` с именем, остальные ноды не затронуты; `dragstart` отменён.

**Standards to honor.** `clean-code: DRY` (общий сканер встраиваний и ссылок), `clean-code: error handling` (битая картинка не ломает кадр), `tdd-practices: test independence`.

**Quality checks.**
- Один сканер на ссылки и встраивания (нет второго регулярного разбора в `obsidian/`).
- Замена встраиваний не меняет текст ноды в модели и в файле карты (применяется только к строке, отдаваемой рендеру).
- CSS ограничивает картинку 200 px по высоте и шириной ноды; `pointer-events: none` на `img`.
- Версия 0.2.2 во всех трёх файлах.

---

## Slice 21: Вставка картинки из буфера во время ввода — тир сборщика: **best**

**ACs:** все критерии Slice 21 спека.

**Design intent.** Вставка — единственное место фазы 2, которое пишет в хранилище и может вставить ссылку не туда. Поэтому вся логика гонок собрана в одном классе `ImageInsertion`, который Slice 22 переиспользует. Правило: сначала сохранить файл, потом проверить, что цель ещё актуальна, и только тогда менять текст; файл остаётся в хранилище при любом исходе.

**Structure.**
- `editor/imagePaste.ts` (чистый): `interface PastedImage { name: string; type: string; arrayBuffer(): Promise<ArrayBuffer> }`; `pastedImagesOf(data: { files?: ArrayLike<PastedImage>; items?: ...; getData(type: string): string } | null): PastedImage[]` — берёт `files`, иначе `items` с `kind === "file"`; оставляет только те, у которых `imageExtensionOf` не `null`; возвращает пусто, если есть непустой `text/plain`.
- `editor/textEditSession.ts`: `beginTextEdit` получает опцию `onPasteImages?: (images: PastedImage[], at: { start: number; end: number }) => void`; слушатель `paste` на textarea: если `pastedImagesOf` непусто — `preventDefault()` и вызов опции с позицией курсора на момент вставки; иначе ничего не делает (обычная вставка). Возвращаемый объект получает `insertAt(text: string, at: { start: number; end: number }): void` — вставляет в textarea (позиция зажимается в границы текущего значения), ставит курсор после вставки и выполняет то же обновление черновика, что и событие `input`.
- `editor/imageInsertion.ts`: `class ImageInsertion`, `constructor(deps: { host: Pick<MapHost, "saveAttachment" | "pickVaultImage" | "pickDeviceImage" | "notify">; mapEpoch: () => number; getMap: () => MindMap; isEditing: (id: NodeId) => boolean; insertIntoDraft: (id: NodeId, text: string, at: { start: number; end: number }) => boolean; appendToNodeText: (id: NodeId, line: string) => void; labels: { saveFailed: string } })`; методы `insertPasted(nodeId: NodeId, images: PastedImage[], at: {start:number;end:number}): Promise<void>` (Slice 22 добавит `insertFromMenu`).
- `editor/nodeEdits.ts`: `appendToNodeText(nodeId: NodeId, line: string): void` — один вызов `applyEdit(map => setNodeText(map, { nodeId, text: canonicalNodeText(old === "" ? line : old + "\n" + line) }))`; если нода исчезла — ничего.
- `editor/textEditing.ts`: `insertIntoDraft(nodeId, text, at): boolean` — `true`, если сессия ввода этой ноды жива и вставка выполнена.
- `editor/mapEditor.ts`: поле `mapEpoch` (число), увеличивается и в `loadMap`, и в `reloadMap`; метод `getMapEpoch()` отдаётся в `ImageInsertion`; в `beginEditing` передаётся `onPasteImages`, но только если у хоста есть `saveAttachment`.
- `editor/index.ts`: экспорт `AttachmentFile`, `MapHost.saveAttachment?`.
- `obsidian/pastedImageName.ts` (чистый): `pastedImageName(now: Date, extension: string): string` → `Pasted image ГГГГММДДЧЧММСС.<extension>` (локальное время, нули слева).
- `obsidian/attachmentSaver.ts` (чистый, без импорта `obsidian`): `createAttachmentSaver(deps: { getAvailablePath: (filename: string, sourcePath: string) => Promise<string>; createBinary: (path: string, data: ArrayBuffer) => Promise<{ path: string; extension: string }>; linkTextFor: (file: { path: string; extension: string }, sourcePath: string) => string; sourcePath: () => string; now: () => Date }): (file: AttachmentFile) => Promise<string>`. Имя: если `file.name` задано — собственное имя файла, в котором `# ^ [ ] | \ / : * ? " < >` заменены на `-`, с добавленным `.<extension>`, если имя им не заканчивается; если от имени после этого не осталось ничего, кроме точек, пробелов и расширения, или `file.name === null` — `pastedImageName(now(), file.extension)`. Результат: ссылка, гарантированно с префиксом `!`.
- `obsidian/mapView.ts`: `host.saveAttachment = createAttachmentSaver({ getAvailablePath: (n, s) => this.app.fileManager.getAvailablePathForAttachment(n, s), createBinary: (p, d) => this.app.vault.createBinary(p, d), linkTextFor: (f, s) => this.app.fileManager.generateMarkdownLink(f, s), … })`; уведомление об ошибке — через `host.notify`.
- `i18n.ts` (en и ru): `attachmentSaveFailed` («Could not save the image» / «Не удалось сохранить картинку»).
- `manifest.json`: `minAppVersion` → `1.5.7`; `versions.json`: запись `"0.2.3": "1.5.7"`.
- Версия 0.2.3; README и `docs/manual-testing.md`.

**Collaborators.** `textEditSession` → `ImageInsertion` (через `TextEditing`) → `host.saveAttachment`; `ImageInsertion` → `NodeEdits.appendToNodeText`.

**Control flow (`insertPasted`).**
1. Запомнить `epoch = mapEpoch()`.
2. Для каждой картинки по порядку: прочитать `arrayBuffer()`, вызвать `host.saveAttachment({ name: null, extension, data })` → собрать ссылки. Первая же ошибка → `notify(`${labels.saveFailed}: ${причина}`)`, выйти без изменения текста (уже сохранённые файлы остаются).
3. Проверка актуальности: `mapEpoch() === epoch` и нода ещё есть в `getMap()`; иначе выйти (файл остаётся, ссылка нигде не вставляется).
4. Текст вставки = ссылки через `\n`; если перед позицией вставки есть символ не `\n` — добавить `\n` в начало, если после позиции есть символ не `\n` — добавить `\n` в конец.
5. Если сессия ввода этой ноды жива → `insertIntoDraft`. Иначе (ввод закончился, в том числе нода сменилась на другую) → `appendToNodeText(nodeId, ссылки через "\n")` — отдельный шаг undo; черновик чужой ноды не трогается.
- Отмена ввода (`cancel`) выбрасывает черновик вместе со ссылкой; файл остаётся.

**Test strategy.**
- Новый `editor/imagePaste.test.ts`: только картинки допустимых типов; непустой `text/plain` → пусто; `files` и `items`; не-картинки отфильтрованы.
- Новый `editor/imageInsertion.test.ts` (фейк хоста с управляемыми `Promise`): ссылка вставлена в позицию курсора с переносами строк; несколько картинок — по строке на каждую в порядке буфера; ошибка сохранения → уведомление, текст не изменён; ввод закончился → дописывание в конец одним шагом undo; нода удалена / карта перечитана (`mapEpoch` изменился) / вид закрыт → ссылка нигде не вставлена, файл сохранён; отмена ввода → текст без ссылки; «чужая» редактируемая нода не меняется.
- Новый `editor/mapEditorImagePaste.test.ts` (шаблон `mapEditorNodeMenu.test.ts`): `paste`-событие на реальном textarea в happy-dom (если `ClipboardEvent` недоступен — обычный `Event` с `clipboardData` через `Object.defineProperty`); буфер без картинок — событие не отменено (обычная вставка).
- Новый `obsidian/pastedImageName.test.ts`: формат и нули слева.
- Новый `obsidian/attachmentSaver.test.ts` (фейковые зависимости): имя для вставленной и для именованной; путь берётся из `getAvailablePath`; существующий файл не перезаписывается (ошибка `createBinary` пробрасывается); префикс `!` добавляется, если его нет.
- `format/`: тест на текст ноды со ссылкой-картинкой в строке продолжения: `^id` остаётся в конце первой строки пункта (там его читает `parseMapFile`, `format/` не меняется), остальной файл не меняется.

**Standards to honor.** `clean-code: error handling`, `clean-code: SRP` (гонки в одном классе), `architecture-patterns: dependency direction`, `tdd-practices: test independence`, `ai-ergonomics: explicitness` (контракт `AttachmentFile` явный).

**Quality checks.**
- Ни один путь кода не удаляет и не перезаписывает файл вложения; `createBinary` вызывается только с путём из `getAvailablePath`.
- Ссылка вставляется только после проверки `mapEpoch` и наличия ноды; проверка стоит после **всех** `await`.
- `appendToNodeText` использует `canonicalNodeText` и ровно один вызов `applyEdit`.
- Буфер без картинок и буфер с текстом обрабатываются нативной вставкой (`preventDefault` не вызывается).
- `MapHost.saveAttachment` необязателен: без него textarea не перехватывает вставку.
- `minAppVersion` = `1.5.7` в `manifest.json`, запись в `versions.json` есть.
- Версия 0.2.3 во всех трёх файлах.

---

## Slice 22: Картинка из хранилища или с устройства через меню ноды — тир сборщика: **excellent**

**ACs:** все критерии Slice 22 спека; приёмка фазы (примерно 200 нод) не блокирует и отдельного кода не требует.

**Design intent.** Пункт меню — тонкая обвязка вокруг уже готового `ImageInsertion`; новое здесь только два «выбиратора» на стороне Obsidian и порядок пунктов меню.

**Structure.**
- `editor/nodeMenu.ts`: `NodeMenuLabels` получает `addImage`, `addImageFromVault`, `addImageFromDevice`; `NodeMenuActions` получает необязательное `addImage?: { fromVault?: () => void; fromDevice?: () => void }`; `nodeMenuItems` вставляет пункт «Добавить картинку» **третьим** (после `addSibling`) с подменю из доступных вариантов; пункт опускается, если `addImage` не передан или оба варианта пустые; `DEFAULT_NODE_MENU_LABELS` дополняется.
- `editor/imageInsertion.ts`: `insertFromMenu(nodeId: NodeId, source: "vault" | "device"): Promise<void>`.
- `editor/mapEditor.ts`: передаёт в `NodeMenu` действия, только если хост даёт соответствующие методы (`pickVaultImage`, `pickDeviceImage` + `saveAttachment` для устройства).
- `obsidian/vaultImages.ts` (чистый): `imageFilesOf<T extends { path: string; name?: string }>(files: readonly T[]): T[]` через `isImageFileName`.
- `obsidian/vaultImageModal.ts` (импортирует `obsidian`): `pickVaultImage(app: App, sourcePath: string): Promise<string | null>` на `FuzzySuggestModal<TFile>` (`getItems` → `imageFilesOf(app.vault.getFiles())`, `getItemText` → путь, `onChooseItem` → ссылка через `generateMarkdownLink` с гарантированным `!`; закрытие без выбора разрешает `null` через `window.setTimeout(…, 0)`).
- `obsidian/devicePicker.ts` (чистый, DOM): `pickDeviceFile(doc: Document, accept: string): Promise<File | null>` — создаёт скрытый `input[type=file]` в `doc.body`, вызывает `click()`, разрешается по `change` (первый файл) или `cancel` (`null`), затем убирает элемент. Если ни одно событие не пришло, обещание остаётся в ожидании без побочных эффектов (допустимо).
- `obsidian/mapView.ts`: `host.pickVaultImage`, `host.pickDeviceImage` (`File` → `AttachmentFile { name: file.name, extension: imageExtensionOf(file) , data }`, не картинка → `null`); подписи через `i18n` (`addImage`, `addImageFromVault`, `addImageFromDevice`, en и ru: «Add picture» / «Добавить картинку», «From vault» / «Из хранилища», «From device» / «С устройства»).
- Обновить существующие тесты порядка меню (`nodeMenu.test.ts`, `mapEditorNodeMenu.test.ts`).
- Версия 0.2.4; README и `docs/manual-testing.md`.

**Collaborators.** `nodeMenu` → `MapEditor` → `ImageInsertion` → `host.pick*`/`host.saveAttachment`; `obsidian/` даёт реализации.

**Control flow (`insertFromMenu`).**
1. Запомнить `epoch = mapEpoch()`.
2. `vault`: `link = await host.pickVaultImage()`; `null` → выйти. `device`: `file = await host.pickDeviceImage()`; `null` → выйти.
3. Проверка актуальности (`mapEpoch() === epoch`, нода есть) — до записи; если не прошла, выйти, ничего не сохраняя.
4. `device`: `link = await host.saveAttachment(file)`; ошибка → `notify` с причиной, карта не меняется.
5. Повторная проверка актуальности после `await` (файл при провале остаётся в хранилище).
6. `appendToNodeText(nodeId, link)` — один шаг undo.

**Test strategy.**
- Расширить `editor/nodeMenu.test.ts` и `mapEditorNodeMenu.test.ts`: полный порядок пунктов из спека, пункт отсутствует без действий хоста; подменю «Из хранилища»/«С устройства».
- Расширить `editor/imageInsertion.test.ts`: выбор отменён (`null`) → карта не изменена; ссылка дописывается в конец одним шагом undo; undo не удаляет файл; нода удалена / карта перечитана между выбором и сохранением → ничего не записано/не вставлено; ошибка сохранения → уведомление, карта не изменена.
- Новый `obsidian/vaultImages.test.ts`: только допустимые расширения.
- Новый `obsidian/devicePicker.test.ts` (happy-dom): `change` с файлом, `cancel` → `null`, элемент удаляется.
- `format/`: правка ноды добавлением строки с картинкой меняет в файле только строки пункта этой ноды (сравнение до/после, образец `editedMapPersistence.test.ts`).

**Standards to honor.** `clean-code: SRP`, `clean-code: DRY` (общий `ImageInsertion`, общий помощник ссылки с `!`), `architecture-patterns: dependency direction`, `tdd-practices: behavior-based naming`.

**Quality checks.**
- Пункт «Добавить картинку» стоит третьим; остальной порядок меню неизменен.
- В окно поиска попадают только файлы с расширениями из `IMAGE_EXTENSIONS`.
- `insertFromMenu` не вызывает `saveAttachment`, если карта уже сменилась после выбора.
- `pickDeviceFile` не оставляет `input` в DOM после выбора или отмены.
- Все новые подписи в `en` и `ru`.
- Версия 0.2.4 во всех трёх файлах.

---

## Ревью в конце спека

Запускается один раз по всему диффу после проверки последнего среза. Тиры агентов ревью — не ниже `excellent`; floor-срезов нет, поэтому обязательного `review-coupling` по правилу floor нет, но он включён из-за новых связей `model → render/editor/obsidian`.

| Агент | Тир | Зачем |
|---|---|---|
| `reviewer` | best | Итоговая рекомендация; главный риск — порча заметок и вставка в не ту ноду после асинхронной операции |
| `review-code-quality` | excellent | SRP/DRY (общий сканер ссылок и встраиваний, `ImageInsertion`, рост `handleIntent`) |
| `review-tests` | excellent | Много асинхронных и DOM-тестов: изоляция, управляемые `Promise`, отсутствие ложных пройденных тестов |
| `review-coupling` | excellent | Новые зависимости через `model/index.ts`, границы ESLint, нет импорта `obsidian` вне `obsidian/` |
| `review-org-standards` | excellent | Правила `CLAUDE.md`: русские документы и английский код, версии в трёх файлах, `lint/test/build` перед коммитом |

Не включены: `review-behavioral` (мало истории по новым файлам), `review-team-practices`, `review-ai-ergonomics` (фаза не про это).

## Бэклог после ревью

Отложено по итогам ревью в конце спека (исправления 0.2.5 сделаны, эти пункты — нет):

- `MapEditor` и `obsidian/mapView.ts` растут, подписи расползаются: собрать их в один объект `EditorLabels`, а `mapSession`/`mapEpoch` — в отдельный `MapLifecycle`.
- `MapHost` и `ImageInsertionHost` дублируют типы методов вложений (`saveAttachment`, `pickVaultImage`, `pickDeviceImage`).
- Источник картинки `"vault" | "device"` — сделать данными (таблица источников), а не ветвлением.
- `render/` знает разметку Obsidian (`.internal-embed`, `markdown-rendered`): передавать её через опции.
- Компоненты Obsidian на ноду не освобождаются при удалении ноды (только при новом рендере того же ключа и при закрытии вида).
- Логика `pickDeviceImage` из `mapView.ts` должна жить в `devicePicker.ts`, а `asEmbedLink` — в своём файле.
- Помощник `hasNode(map, id)` в `model/` вместо повторяющихся `map.nodes.has(id)`.
- Регулярное выражение огороженного блока кода общее с `format/codeLines.ts`; правила закрывающего ограждения по CommonMark.
- Многострочный встроенный код (обратные кавычки через перенос строки) в сканере ссылок.
- Не-картинка, выбранная на устройстве, молча отбрасывается — возможно, нужно уведомление.
- ОТКРЫТЫЙ РИСК, нужна ручная проверка в Obsidian, прежде чем говорить пользователям, что это работает: «Добавить картинку» делает ноду многострочной, а формат держит `^id` на ПЕРВОЙ строке пункта. Obsidian может узнавать идентификатор блока только в конце последней строки пункта, тогда `[[карта#^id]]` перестанет находиться, а сам идентификатор будет виден в режиме чтения. Если ручная проверка из `docs/manual-testing.md` не пройдёт — планировать изменение формата (идентификатор на последней строке, с миграцией) отдельной задачей Bee.
- Уведомление (Notice) о сохранённых, но не вставленных ссылкой файлах: сейчас об этом пишет только `console.warn`.
- Экранированные кавычки и вложенные скобки внутри заголовка Markdown-ссылки (`[a](x.md "a \" b")`, `(a (b))`) по-прежнему не распознаются.

## Escalation Log

*(пусто; `/bee:plan-implementer` дописывает сюда односторонние повышения тира с причинами)*
