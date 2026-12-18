# 📚 SmartLib

**A beautiful personal book library for Obsidian.** Book cards and wooden shelves, reading stats and a yearly goal, rich book notes for quotes and ideas, online cover search — all stored as plain Markdown notes in your vault.

*Русская версия — [ниже](#-по-русски).*

![Library](assets/library.png)

## Features

- **Library catalog** — cards with covers, status, rating and category; filter by status, category, year or text; sort six ways; switch between a **grid** and **shelves by category**.
- **Reading stats** — books finished, a yearly goal with a progress ring (click to change), average per year with a clickable chart, average rating.
- **Add books in seconds** — search online by title or author and pick a result: the cover, author, summary and category are filled in for you. Or paste a screenshot (Ctrl+V), drop an image, or paste a link.
- **Book notes** — a header with cover, status switch, star rating and finish date; sections for summary, key ideas, quotes, things to apply, your thoughts and related notes. Counters show how many ideas, quotes and actions you've collected.
- **Mentions** — every book note shows which of your notes link to it.
- **Graph links (MOC)** — helper notes connect *Library → category → book*, so your books form a tidy cluster in the graph view. They update automatically.
- **Edit and delete** right from the catalog; deleted notes go to the trash.
- **Your categories, your colors** — add, rename (also renames them in every book) and recolor categories in settings.
- **Russian and English** interface.
- **No other plugins needed** — works without Dataview or Templater.

| Shelves | Book note |
|---|---|
| ![Shelves](assets/shelves.png) | ![Book note](assets/book.png) |

| Online search | Light theme |
|---|---|
| ![Search](assets/search.png) | ![Light theme](assets/light.png) |

## Getting started

1. Install **SmartLib** from *Settings → Community plugins → Browse* and enable it.
2. Click the 📚 **library** icon in the left ribbon (or run the command **SmartLib: Open library**). The library note is created for you.
3. Press **Add book**, search for a title, pick a result and save. That's it.

Every book is a regular note in the books folder (`Library/Books` by default) with properties:

```yaml
title: Atomic Habits
author: James Clear
cover: "[[Library/Covers/Atomic Habits.jpg]]"
genre: Self-development
status: Read          # To read · Reading · Read
rating: 5             # 0–5
read: 2026-08         # month you finished it
added: 2026-05-05
```

The library and the book header are rendered by small code blocks:

````markdown
```smartlib
library
```
````

Use `book` for the book header and `links` for the list of mentions. New book notes get them automatically. Creating an empty note in the books folder turns it into a book note too.

## Settings

- **Language** — Russian or English (or follow Obsidian).
- **Folders** — books, covers, library note, optional custom template.
- **Categories** — name and color; renaming updates all books.
- **Catalog** — yearly goal, default view, hide the standard title and properties, animations.
- **Online search** — on/off, sources, optional Google Books API key, save covers into the vault.
- **Graph (MOC)** — on/off and folder.

## Network use and privacy

SmartLib only goes online when **you** search for a book or a cover in the “Add book” window, and when a found cover is downloaded. Requests go only to the source you choose in settings:

- [LitRes](https://www.litres.ru) — best for books in Russian;
- [Open Library](https://openlibrary.org);
- [Google Books](https://books.google.com) — only with your own API key (in automatic mode).

The search query is the only thing sent. No telemetry, no accounts, no ads. Everything else stays in your vault.

## Support

Found a bug or have an idea? [Open an issue](https://github.com/logiforce/smartlib/issues).

---

## 🇷🇺 По-русски

**SmartLib — красивая личная библиотека книг для Obsidian.** Карточки и деревянные полки, статистика чтения и цель на год, заметки о книгах с цитатами и мыслями, поиск обложек в интернете. Всё хранится в обычных Markdown-заметках вашего хранилища.

**Что умеет:**

- **Каталог.** Карточки с обложкой, статусом, оценкой и тематикой. Фильтры по статусу, тематике, году и тексту, шесть видов сортировки, вид «сетка» или «полки по тематикам».
- **Статистика.** Сколько прочитано, цель на год с кольцом прогресса, среднее за год с графиком, средняя оценка.
- **Добавление книги за секунды.** Найдите книгу по названию или автору и выберите результат: обложка, автор, описание и тематика подставятся сами. Ещё можно вставить скриншот (Ctrl+V), перетащить картинку или вставить ссылку.
- **Заметка о книге.** Шапка с обложкой, статусом, звёздами и месяцем прочтения. Разделы: описание, важные мысли, цитаты, хочу применить, моё мнение, связанные заметки. Счётчики мыслей, цитат и выполненных действий.
- **Упоминания.** Внизу заметки видно, какие заметки ссылаются на книгу.
- **Граф (MOC).** Служебные заметки «Библиотека → тематика → книга», чтобы книги в графе были связаны. Обновляются сами.
- **Тематики и цвета.** Их можно добавлять, переименовывать (тематика обновится во всех книгах) и перекрашивать в настройках.
- **Два языка.** Русский и английский.
- **Без других плагинов.** Dataview и Templater не нужны.

**Как начать:** включите плагин, нажмите значок 📚 на боковой панели, затем «Добавить книгу».

**Интернет:** плагин обращается к LitRes, Open Library или Google Books только когда вы ищете книгу или обложку. Отправляется только поисковый запрос, никакой телеметрии.

## License

[MIT](LICENSE)
