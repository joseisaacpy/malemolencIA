interface MediaSessionInput {
  title: string;
  onNext: () => void;
  onPrevious: () => void;
}

/** Publica a faixa atual e os botões de próxima/anterior da tela de bloqueio. */
export function applyMediaSession({
  title,
  onNext,
  onPrevious,
}: MediaSessionInput): void {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title,
    artist: "MalemolencIA lab",
  });
  navigator.mediaSession.setActionHandler("nexttrack", onNext);
  navigator.mediaSession.setActionHandler("previoustrack", onPrevious);
}
