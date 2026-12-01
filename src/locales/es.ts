import { register } from "../i18n.ts";

const es = {
  "token.missing":
    "Falta VERTICE_BOT_TOKEN: definalo en `.env` (raiz del paquete) o en la linea de comando, " +
    "ej.: VERTICE_BOT_TOKEN=vtb_… npm run radio — el `vtb_…` viene del panel, pestana Bots.",

  "connected": "conectado como @{user}; usa !play <link o nombre> en cualquier canal " +
    "(o @{user} play <nombre>)",
  "voice_rooms": "salas de voz liberadas: {rooms}",
  "could_not_connect": "no se pudo conectar: {error}",

  "notify.play_failed": 'no se pudo reproducir "{title}": {error}',
  "notify.now_playing": "reproduciendo ahora: {title}{author} ({duration})",
  "notify.queue_finished": "la cola terminó",

  "play.empty": "envia un link o nombre: !play https://youtu.be/… [sala] | !play legion urbana",
  "play.link_error": "no se pudo abrir ese link: {error}",
  "play.not_found": 'nada encontrado para "{request}": {error}',
  "play.searched": 'busque "{title}" y encontre: {chosen}{author} ({duration}) en {where}',
  "play.playlist": 'playlist "{title}": {n} pista(s) en cola en {where}',
  "play.unavailable": "esa pista no esta disponible",
  "play.already": 'ya se esta reproduciendo o en cola: "{title}"',
  "play.status": "{status}: {title}{author} ({duration}) en {where}",

  "pause.none": "nada reproduciendo para pausar",
  "pause.ok": "pausado: {title}",

  "resume.none": "nada estaba pausado",
  "resume.ok": "reanudando: {title}",

  "playlist.empty": "nada en cola: usa !play <link>",
  "playlist.room": "sala: {room}",
  "playlist.status": "{status}: {title} — {author} ({duration})",
  "playlist.more": "… y {n} mas en cola",

  "enter.already": "ya estoy en {room}",
  "enter.ok": "en sala {room} — !play <link> para reproducir",

  "leave.left": "sali de voz",
  "leave.not_in": "no estaba en voz",

  "stop.ok": "detuve y limpie la cola",
  "stop.none": "nada reproduciendo ni en cola",

  "next.none": "nada reproduciendo",
  "next.skipped": "saltado: {title}",

  "shuffle.empty": "cola vacia",
  "shuffle.ok": "mezcle {n} pista(s) en cola",

  "loop.status": "loop: {mode}",
  "loop.usage": "usa: !loop off | track | queue",

  "preview.empty": "nada en cola",
  "preview.next": "siguiente: {title}{author} ({duration})",
  "preview.none": "sin siguiente pista (loop track?)",

  "video.on": "video activado — mostrando la pista actual",
  "video.off": "video desactivado",
  "video.waiting": "video activado — la imagen empieza cuando suene una pista",
  "video.no_room": "entra a una sala de voz primero: !enter [sala]",
  "video.failed": "no pude activar el video: {error}",
  "video.quality": "Calidad del video",
  "video.quality_ok": "calidad del video: {height}p",
  "video.quality_usage": "elige el tamano: !video 480 | 720 | 1080",
  "video.ended": "Transmisión finalizada",
  "video.ended_subtitle": "La cola terminó",

  "rooms.all_rooms": "todas las salas",
  "rooms.none": "ninguna",
  "rooms.no_unlocked":
    "ninguna sala de voz esta liberada para el bot — abre el panel, libera las salas " +
    'en "canales de voz" y reinicia el bot',
  "rooms.no_room": 'no existe sala "{requested}" liberada (tengo: {rooms})',
  "rooms.no_dest":
    "no se en que sala reproducir: indicala en el comando (ej.: !play <link> {example}) " +
    "— tengo: {rooms}",
  "rooms.no_access": "no pude entrar a {code}: {reason}",
  "rooms.no_access_all":
    "no pude entrar a {rooms}: el servidor rechazo el acceso — " +
    'libera la sala en "canales de voz" en el panel y reinicia el bot',
  "rooms.no_access_many": "no pude entrar a ninguna sala ({detail}) — revisa las salas de voz liberadas en el panel",

  "rooms.recusa_aviso": " ({rooms} no acepto el bot)",
  "youtube.not_found": "no encontre el video {id}",
  "youtube.no_results": "sin resultados",
  "youtube.playlist_empty": "esa playlist no tiene videos que el bot pueda tocar",
  "youtube.ffmpeg_error": "ffmpeg salio con codigo {code}",
  "youtube.video_unavailable": "YouTube no libero el video de esta pista",
  "duration.live": "en vivo",
  "status.playing": "reproduciendo",
  "status.queued": "en cola",
  "status.paused": "pausado",
  "help.title": "Comandos disponibles:",
  "desc.play": "reproduce un link, una playlist o busca por nombre [sala]",
  "desc.pause": "pausa lo que se reproduce",
  "desc.resume": "reanuda desde donde paro",
  "desc.playlist": "muestra la cola",
  "desc.queue": "atalho de playlist",
  "desc.enter": "entra a la sala de voz [sala]; sin argumento, la sala de quien llamo",
  "desc.stop": "detiene la reproduccion y limpia la cola (sigue en voz)",
  "desc.leave": "sale de voz y limpia la cola",
  "desc.next": "salta a la siguiente pista",
  "desc.skip": "atalho de next",
  "desc.shuffle": "mezcla la cola",
  "desc.loop": "define el modo de repeticion: off, track o queue",
  "desc.preview": "muestra la siguiente pista a reproducir",
  "desc.video": "activa o desactiva el video de YouTube, o elige 480/720/1080",
  "desc.help": "lista los comandos disponibles",

  "btn.pause": "Pausar",
  "btn.resume": "Reanudar",
  "btn.next": "Siguiente",
  "btn.shuffle": "Mezclar",
  "btn.loop": "Repetir: {mode}",
  "btn.stop": "Detener",
  "btn.leave": "Salir",
  "btn.video": "Video",
  "btn.video_off": "Sin video",
  "interaction.failed": "no pude ejecutar ese boton: {error}",
};

register("es", es);
export default es;