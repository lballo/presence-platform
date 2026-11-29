const AUDIO = /\.(mp3|m4a|wav|ogg|oga|opus|aac|flac|weba)$/i;

/** Un fichier son (d'après son adresse ou son nom) : lu dans la page plutôt que proposé en téléchargement. */
export const isAudio = (b: { url: string; name: string }) => AUDIO.test(b.url.split("?")[0]) || AUDIO.test(b.name.trim());
