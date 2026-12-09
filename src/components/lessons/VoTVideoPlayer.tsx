import React, { useState } from 'react';
import { ExternalLink, MonitorPlay, Tv } from 'lucide-react';
import type { LessonVideo, VideoPlayerMode } from '../../types/models';

interface VoTVideoPlayerProps {
  video: LessonVideo;
  mode: VideoPlayerMode;
  onModeChange?: (mode: VideoPlayerMode) => void;
  onOpenedExternal?: () => void;
}

export const VoTVideoPlayer: React.FC<VoTVideoPlayerProps> = ({
  video,
  mode,
  onModeChange,
  onOpenedExternal,
}) => {
  const [startSec, setStartSec] = useState(0);
  const ytWatchUrl = `https://www.youtube.com/watch?v=${video.id}${startSec > 0 ? `&t=${startSec}s` : ''}`;
  const ytEmbedUrl = `https://www.youtube.com/embed/${video.id}?enablejsapi=1&rel=0&start=${startSec}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {mode === 'embed' && (
        /* IMPORTANT FOR TAMPERMONKEY VoT:
           No sandbox attribute, no COEP headers, and zero overlapping div overlays over iframe! */
        <div className="vot-video-wrapper" data-testid="vot-safe-video-container">
          <iframe
            key={`${video.id}-${startSec}`}
            src={ytEmbedUrl}
            title={`ChessQuest Video ${video.id}`}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
      )}

      {mode === 'youtube_tab' && (
        <div
          className="cq-card-elevated"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 12,
            padding: 28,
          }}
        >
          <img
            src={video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`}
            alt={video.channel}
            style={{ width: '100%', maxWidth: 360, borderRadius: 12, aspectRatio: '16/9', objectFit: 'cover' }}
          />
          <p className="cq-muted">
            Режим B (Запасной для озвучки VoT): открой урок в новой вкладке YouTube, посмотри с переводом TamperMonkey и нажми «Урок пройден».
          </p>
          <a
            href={ytWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cq-btn cq-btn-primary"
            onClick={() => onOpenedExternal?.()}
          >
            <ExternalLink size={16} />
            Открыть на YouTube для озвучки (VoT)
          </a>
        </div>
      )}

      {mode === 'html5' && (
        <div className="vot-video-wrapper">
          {video.directUrl ? (
            <video src={video.directUrl} controls playsInline />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: 20,
                textAlign: 'center',
              }}
            >
              <p className="cq-muted">Этот урок использует видео с YouTube. Переключись на встроенный плеер или открой вкладку YouTube.</p>
              <button type="button" className="cq-btn cq-btn-primary cq-btn-sm" onClick={() => onModeChange?.('embed')}>
                Вернуть YouTube-плеер
              </button>
            </div>
          )}
        </div>
      )}

      {/* Controls strictly BELOW the player so VoT button inside frame is never obstructed */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {video.chapters?.map((ch) => (
            <button
              key={ch.label}
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => setStartSec(ch.timeSec)}
            >
              {Math.floor(ch.timeSec / 60)}:{String(ch.timeSec % 60).padStart(2, '0')} · {ch.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {onModeChange && (
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => onModeChange(mode === 'embed' ? 'youtube_tab' : 'embed')}
            >
              {mode === 'embed' ? <Tv size={14} /> : <MonitorPlay size={14} />}
              {mode === 'embed' ? 'Режим B (вкладка YT)' : 'Режим A (встроенный)'}
            </button>
          )}
          <a
            href={ytWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cq-btn cq-btn-sm"
            onClick={() => onOpenedExternal?.()}
          >
            <ExternalLink size={14} />
            YouTube
          </a>
        </div>
      </div>
    </div>
  );
};
