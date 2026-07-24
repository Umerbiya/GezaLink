import { useVideoPlayer, VideoView } from 'expo-video';
import React from 'react';
import { StyleSheet } from 'react-native';

/**
 * Tap-to-play only, no autoplay — mobile data cost is a real constraint for
 * our users. Bandwidth-conscious by construction, not by a `preload` flag:
 * the parent must not mount this component (and therefore this hook) until
 * the user has explicitly tapped play, so no bytes are fetched on gallery
 * load — the RN equivalent of `<video preload="metadata">`.
 */
export function VideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  return (
    <VideoView
      style={styles.video}
      player={player}
      allowsPictureInPicture={false}
      nativeControls
      contentFit="contain"
    />
  );
}

const styles = StyleSheet.create({
  video: {
    width: '100%',
    height: 220,
    borderRadius: 12,
    backgroundColor: '#000',
  },
});
