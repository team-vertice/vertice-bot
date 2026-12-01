import { register } from "../i18n.ts";

const en = {
  "token.missing":
    "Missing VERTICE_BOT_TOKEN: define it in `.env` (package root) or on the command line, " +
    "ex.: VERTICE_BOT_TOKEN=vtb_… npm run radio — the `vtb_…` comes from the panel, Bots tab.",

  "connected": "connected as @{user}; use !play <link or name> in any channel " +
    "(or @{user} play <name>)",
  "voice_rooms": "voice rooms unlocked: {rooms}",
  "could_not_connect": "could not connect: {error}",

  "notify.play_failed": 'could not play "{title}": {error}',
  "notify.now_playing": "now playing: {title}{author} ({duration})",
  "notify.queue_finished": "the queue ended",

  "play.empty": "send a link or name: !play https://youtu.be/… [room] | !play legion urbana",
  "play.link_error": "could not open that link: {error}",
  "play.not_found": 'found nothing for "{request}": {error}',
  "play.searched": 'searched "{title}" and found: {chosen}{author} ({duration}) in {where}',
  "play.playlist": 'playlist "{title}": {n} track(s) in queue in {where}',
  "play.unavailable": "that track is not available",
  "play.already": 'already playing or queued: "{title}"',
  "play.status": "{status}: {title}{author} ({duration}) in {where}",

  "pause.none": "nothing is playing to pause",
  "pause.ok": "paused: {title}",

  "resume.none": "nothing was paused",
  "resume.ok": "resuming: {title}",

  "playlist.empty": "nothing in queue: use !play <link>",
  "playlist.room": "room: {room}",
  "playlist.status": "{status}: {title} — {author} ({duration})",
  "playlist.more": "… and {n} more in queue",

  "enter.already": "already in {room}",
  "enter.ok": "in room {room} — !play <link> to play",

  "leave.left": "left voice",
  "leave.not_in": "I was not in voice",

  "stop.ok": "stopped and cleared the queue",
  "stop.none": "nothing playing or queued",

  "next.none": "nothing is playing",
  "next.skipped": "skipped: {title}",

  "shuffle.empty": "queue is empty",
  "shuffle.ok": "shuffled {n} track(s) in queue",

  "loop.status": "loop: {mode}",
  "loop.usage": "use: !loop off | track | queue",

  "preview.empty": "nothing in queue",
  "preview.next": "next: {title}{author} ({duration})",
  "preview.none": "no next track (loop track?)",

  "video.on": "video on — showing the current track",
  "video.off": "video off",
  "video.waiting": "video on — the picture starts when a track plays",
  "video.no_room": "enter a voice room first: !enter [room]",
  "video.failed": "could not turn the video on: {error}",
  "video.quality": "Video quality",
  "video.quality_ok": "video quality: {height}p",
  "video.quality_usage": "choose a size: !video 480 | 720 | 1080",
  "video.ended": "Broadcast ended",
  "video.ended_subtitle": "The queue is empty",

  "rooms.all_rooms": "all rooms",
  "rooms.none": "none",
  "rooms.no_unlocked":
    "no voice room is unlocked for the bot — open the panel, unlock the rooms " +
    'in "voice channels" and restart the bot',
  "rooms.no_room": 'no room "{requested}" is unlocked (have: {rooms})',
  "rooms.no_dest":
    "do not know which room to play in: say it in the command (ex.: !play <link> {example}) " +
    "— have: {rooms}",
  "rooms.no_access": "could not enter {code}: {reason}",
  "rooms.no_access_all":
    "could not enter {rooms}: server refused access — " +
    'unlock the room in "voice channels" in the panel and restart the bot',
  "rooms.no_access_many": "could not enter any room ({detail}) — check unlocked voice rooms in the panel",

  "rooms.recusa_aviso": " ({rooms} did not accept the bot)",
  "youtube.not_found": "could not find video {id}",
  "youtube.no_results": "no results",
  "youtube.playlist_empty": "that playlist has no videos the bot can play",
  "youtube.ffmpeg_error": "ffmpeg exited with code {code}",
  "youtube.video_unavailable": "YouTube did not release video for this track",
  "duration.live": "live",
  "status.playing": "playing",
  "status.queued": "queued",
  "status.paused": "paused",
  "help.title": "Available commands:",
  "desc.play": "plays a link, a playlist or searches by name [room]",
  "desc.pause": "pauses what is playing",
  "desc.resume": "resumes from where it stopped",
  "desc.playlist": "shows the queue",
  "desc.queue": "alias for playlist",
  "desc.enter": "enters voice room [room]; without argument, the caller's room",
  "desc.stop": "stops playback and clears the queue (stays in voice)",
  "desc.leave": "leaves voice and clears the queue",
  "desc.next": "skips to the next track",
  "desc.skip": "alias for next",
  "desc.shuffle": "shuffles the queue",
  "desc.loop": "sets repeat mode: off, track or queue",
  "desc.preview": "shows the next track to play",
  "desc.video": "turns the YouTube video on/off, or picks 480/720/1080",
  "desc.help": "lists available commands",

  "btn.pause": "Pause",
  "btn.resume": "Resume",
  "btn.next": "Next",
  "btn.shuffle": "Shuffle",
  "btn.loop": "Loop: {mode}",
  "btn.stop": "Stop",
  "btn.leave": "Leave",
  "btn.video": "Video",
  "btn.video_off": "Video off",
  "interaction.failed": "could not run that button: {error}",
};

register("en", en);
export default en;