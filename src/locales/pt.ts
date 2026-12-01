import { register } from "../i18n.ts";

const pt = {
  "token.missing":
    "Falta VERTICE_BOT_TOKEN: defina em `.env` (raiz do pacote) ou na linha de comando, " +
    "ex.: VERTICE_BOT_TOKEN=vtb_… npm run radio — o `vtb_…` vem do painel, aba Bots.",

  "connected": "conectado como @{user}; use !play <link ou nome> em qualquer canal " +
    "(ou @{user} play <nome>)",
  "voice_rooms": "salas de voz liberadas: {rooms}",
  "could_not_connect": "nao foi possivel conectar: {error}",

  "notify.play_failed": 'nao foi possivel tocar "{title}": {error}',
  "notify.now_playing": "tocando agora: {title}{author} ({duration})",
  "notify.queue_finished": "a fila terminou",

  "play.empty": "envie um link ou nome: !play https://youtu.be/… [sala] | !play legião urbana",
  "play.link_error": "nao foi possivel abrir esse link: {error}",
  "play.not_found": 'nada encontrado para "{request}": {error}',
  "play.searched": 'busquei "{title}" e achei: {chosen}{author} ({duration}) em {where}',
  "play.playlist": 'playlist "{title}": {n} faixa(s) na fila em {where}',
  "play.unavailable": "essa faixa nao esta disponivel",
  "play.already": 'ja esta tocando ou na fila: "{title}"',
  "play.status": "{status}: {title}{author} ({duration}) em {where}",

  "pause.none": "nada tocando para pausar",
  "pause.ok": "pausado: {title}",

  "resume.none": "nada estava pausado",
  "resume.ok": "retomando: {title}",

  "playlist.empty": "nada na fila: use !play <link>",
  "playlist.room": "sala: {room}",
  "playlist.status": "{status}: {title} — {author} ({duration})",
  "playlist.more": "… e mais {n} na fila",

  "enter.already": "ja estou em {room}",
  "enter.ok": "na sala {room} — !play <link> para tocar",

  "leave.left": "sai da voz",
  "leave.not_in": "eu nao estava na voz",

  "stop.ok": "parei e limpei a fila",
  "stop.none": "nada tocando ou na fila",

  "next.none": "nada tocando",
  "next.skipped": "pulei: {title}",

  "shuffle.empty": "fila vazia",
  "shuffle.ok": "embaralhei {n} faixa(s) na fila",

  "loop.status": "loop: {mode}",
  "loop.usage": "use: !loop off | track | queue",

  "preview.empty": "nada na fila",
  "preview.next": "proxima: {title}{author} ({duration})",
  "preview.none": "sem proxima faixa (loop track?)",

  "video.on": "video ligado — mostrando a faixa atual",
  "video.off": "video desligado",
  "video.waiting": "video ligado — a imagem comeca quando uma faixa tocar",
  "video.no_room": "entre em uma sala de voz primeiro: !enter [sala]",
  "video.failed": "nao consegui ligar o video: {error}",
  "video.quality": "Qualidade do video",
  "video.quality_ok": "qualidade do video: {height}p",
  "video.quality_usage": "escolha o tamanho: !video 480 | 720 | 1080",
  "video.ended": "Transmissão finalizada",
  "video.ended_subtitle": "A fila terminou",

  "rooms.all_rooms": "todas as salas",
  "rooms.none": "nenhuma",
  "rooms.no_unlocked":
    "nenhuma sala de voz esta liberada para o bot — abra o painel, libere as salas " +
    'em "canais de voz" e reinicie o bot',
  "rooms.no_room": 'nao existe sala "{requested}" liberada (tenho: {rooms})',
  "rooms.no_dest":
    "nao sei em qual sala tocar: diga no comando (ex.: !play <link> {example}) " +
    "— tenho: {rooms}",
  "rooms.no_access": "nao consegui entrar em {code}: {reason}",
  "rooms.no_access_all":
    "nao consigo entrar em {rooms}: o servidor recusou o acesso — " +
    'libere a sala em "canais de voz" no painel e reinicie o bot',
  "rooms.no_access_many": "nao consegui entrar em nenhuma sala ({detail}) — confira as salas de voz liberadas no painel",

  "rooms.recusa_aviso": " ({rooms} nao aceitou o bot)",
  "youtube.not_found": "nao achei o video {id}",
  "youtube.no_results": "nenhum resultado",
  "youtube.playlist_empty": "essa playlist nao tem videos que o bot consiga tocar",
  "youtube.ffmpeg_error": "ffmpeg saiu com codigo {code}",
  "youtube.video_unavailable": "o YouTube nao liberou o video desta faixa",
  "duration.live": "ao vivo",
  "status.playing": "tocando",
  "status.queued": "na fila",
  "status.paused": "pausado",
  "help.title": "Comandos disponiveis:",
  "desc.play": "toca um link, uma playlist ou busca pelo nome [sala]",
  "desc.pause": "pausa o que esta tocando",
  "desc.resume": "retoma a partir de onde parou",
  "desc.playlist": "mostra a fila",
  "desc.queue": "atalho para playlist",
  "desc.enter": "entra na sala de voz [sala]; sem argumento, a sala de quem chamou",
  "desc.stop": "para a reproducao e limpa a fila (continua na voz)",
  "desc.leave": "sai da voz e limpa a fila",
  "desc.next": "pula para a proxima faixa",
  "desc.skip": "atalho para next",
  "desc.shuffle": "embaralha a fila",
  "desc.loop": "define o modo de repeticao: off, track ou queue",
  "desc.preview": "mostra a proxima faixa a tocar",
  "desc.video": "liga ou desliga o video do YouTube, ou escolhe 480/720/1080",
  "desc.help": "lista os comandos disponiveis",

  "btn.pause": "Pausar",
  "btn.resume": "Retomar",
  "btn.next": "Proxima",
  "btn.shuffle": "Embaralhar",
  "btn.loop": "Repetir: {mode}",
  "btn.stop": "Parar",
  "btn.leave": "Sair",
  "btn.video": "Video",
  "btn.video_off": "Sem video",
  "interaction.failed": "nao consegui executar esse botao: {error}",
};

register("pt", pt);
export default pt;