# ios-mirror

Espelho e controle do simulador iOS via browser, usando idb (iOS Device Bridge).

## O que foi feito

### Estrutura do projeto

```
ios-mirror/
├── server.js        — servidor Node.js (stream + API de controle)
├── package.json
└── public/
    └── index.html   — interface web
```

### server.js

- Detecta automaticamente o simulador com `Booted` via `xcrun simctl`
- Inicia o `idb_companion` se não estiver rodando, e conecta o cliente `idb`
- Serve o stream MJPEG do simulador em `GET /stream`
- Distribui o stream para múltiplos clientes simultaneamente
- Se o stream cair, reinicia o companion e o processo automaticamente

**Rotas disponíveis:**

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/stream` | Stream MJPEG ao vivo do simulador |
| `GET` | `/info` | UDID e caminho do idb |
| `GET` | `/screenshot` | Screenshot em PNG (download) |
| `POST` | `/tap` | `{ x, y }` — toque na tela |
| `POST` | `/swipe` | `{ x1, y1, x2, y2 }` — arrastar |
| `POST` | `/text` | `{ text }` — digitar texto |
| `POST` | `/button` | `{ name }` — botão de hardware |
| `POST` | `/key` | `{ keycode }` — tecla por keycode |
| `POST` | `/memwarn` | Simular aviso de memória baixa |

Botões de hardware disponíveis: `HOME`, `LOCK`, `SIDE_BUTTON`, `SIRI`, `APPLE_PAY`

### index.html

Interface com:
- Frame de iPhone estilizado com Dynamic Island (indica status: OFFLINE / LIVE)
- Botão lateral do frame → envia LOCK
- Botões de volume decorativos
- Glow ambiente atrás do frame
- Clique na tela → `POST /tap` com coordenadas mapeadas para 390×844
- Arrasto na tela → `POST /swipe`
- Painel direito: botões HOME, LOCK, SIRI, Side Button, Screenshot, Mem Warning, Swipe Up/Down
- Campo de texto no rodapé → `POST /text`
- Atalhos de teclado: `Esc` = HOME, `Backspace` = Delete no dispositivo

## Como rodar

**Pré-requisito:** simulador iOS com status `Booted` aberto no Xcode.

```bash
cd ~/.claude/projects/ios-mirror
npm install
node server.js
```

Acessa em: `http://localhost:3000`

Da rede local: `http://192.168.1.61:3000`

## Dependências instaladas

| Ferramenta | Versão | Como foi instalado |
|---|---|---|
| `idb_companion` | 1.1.8 | `brew install idb-companion` (tap `facebook/fb`) |
| `fb-idb` (cliente Python) | 1.1.7 | `pip install fb-idb` no venv `~/idb-env/` com Python 3.12 |
| `express` | ^4.19.2 | `npm install` |

**Obs:** o cliente `fb-idb` não é compatível com Python 3.14 (versão padrão do sistema). Por isso está instalado em `~/idb-env/` com Python 3.12 via mise. O alias `idb` no `~/.zshrc` aponta para esse venv.

## Problemas conhecidos

- `idb video-stream` precisa que o `idb_companion` esteja ativo antes de ser chamado. O servidor agora inicializa o companion automaticamente, mas se o simulador for reiniciado, pode ser necessário reconectar manualmente: `idb connect <UDID>`
- `idb video` (gravação de arquivo) tem um bug na versão 1.1.8 e não salva o arquivo. Alternativa funcional: `xcrun simctl io <UDID> recordVideo arquivo.mp4`
- O `xcode-select` precisou ser apontado para o Xcode.app completo (estava no CommandLineTools): `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`
