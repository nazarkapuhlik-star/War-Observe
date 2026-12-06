# Сборка установщиков

```bash
npm run build           # production-сборка (если dist/ отсутствует, соберётся сам)
npm run package         # все артефакты в release/
npm run release         # package + публикация GitHub Release v<version>
```

## Две сборки

| Команда | Результат | Зачем |
| --- | --- | --- |
| `npx vite build` | `dist/` | обычная сборка для сервера/лаунчера |
| `SINGLE_FILE=1 npx vite build` | `dist-single/index.html` | **один самодостаточный HTML** (~1 МБ): JS и CSS инлайнятся, формат — classic IIFE |

`dist-single/index.html` запускается **двойным кликом с file://** — без сервера,
без CORS, без сетевых запросов. Именно он кладётся в архивы как
`WAR-OBSERVE.html` и встраивается в Linux-бинарник.

## Что получается в `release/`

| Файл | Что это | Требования |
| --- | --- | --- |
| `war-observe-<v>-linux-x64` | самодостаточный ELF-лаунчер, игра встроена | `python3` |
| `war_observe_<v>_amd64.deb` | Debian/Ubuntu пакет, ярлык в меню | `python3` |
| `war-observe-<v>-windows.zip` | папка с `install-windows.bat` (ярлык в «Пуске») | `python3` или Node.js |
| `war-observe-<v>-web.zip` | статическая сборка + скрипты запуска | любой мини-сервер |
| `checksums.txt` | SHA-256 всех артефактов | — |

## Как устроен Linux-лаунчер

`packaging/launcher.c` компилируется gcc в маленький бинарник (≈17 КБ). К нему
дописывается zip-архив игры и служебный трейлер:

```
[ELF-лаунчер][zip с игрой][uint64 длина zip][16 байт "WAROBSERVE-PL01"]
```

При запуске лаунчер читает свой хвост, распаковывает архив в
`$TMPDIR/warobserve-<pid>/app`, поднимает `python3 -m http.server` на
**свободном порту** с привязкой к `127.0.0.1` и открывает браузер
(`$BROWSER`, `xdg-open`, `open`). Завершение — Ctrl+C.

Пересобрать только лаунчер:

```bash
gcc -O2 -s -o /tmp/launcher packaging/launcher.c && ls -la /tmp/launcher
```

## Почему не Electron/NSIS

В окружении сборки нет NSIS/wine/npm-доступа к бинарникам Electron, поэтому
установщики собраны на stdlib Node + gcc: zip-писатель, ar/tar-писатель для
`.deb`, встроенный payload для ELF. Никаких внешних зависимостей и сети.
