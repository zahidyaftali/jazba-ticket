import { useEffect, useState } from 'react';
import type { EventVideo } from '../../api/_lib/codeEvents';

// Tailwind's md: phones are narrower.
const WIDE = '(min-width: 768px)';

function useWide(): boolean {
  const [wide, setWide] = useState(
    () => typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia(WIDE).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(WIDE);
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/** The event's promo: the vertical reel on phones, the landscape video on
 *  wider screens. Only one player is loaded. */
export default function EventVideoSection({ video, title }: { video: EventVideo; title: string }) {
  const wide = useWide();
  const vertical = !wide && !!video.vertical;
  const id = vertical ? video.vertical! : video.landscape;
  return (
    <section>
      <h2 className="font-display font-bold text-2xl leading-[0.95] border-b border-black pb-4">Watch the promo</h2>
      <div
        className={`relative overflow-hidden bg-black mt-8 ${
          vertical ? 'mx-auto w-full max-w-[360px] aspect-[9/16]' : 'w-full aspect-video'
        }`}
      >
        <iframe
          key={id}
          src={`https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1`}
          title={`${title}: promo video`}
          className="absolute inset-0 w-full h-full border-0"
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    </section>
  );
}
