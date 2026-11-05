package expo.modules.radioportplayer

import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.DeviceInfo
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import java.util.IdentityHashMap

/**
 * 交给 MediaSession 的播放器（通知栏、锁屏、耳机、蓝牙都经过它）。
 *
 * 队列在 JS，播放器里永远只有一首。为了让通知栏、锁屏和耳机也有上一首 / 下一首，
 * 在可用命令里补上 SEEK_TO_NEXT / PREVIOUS(_MEDIA_ITEM)；按下时不真的 seek，
 * 而是交给 onRemote，由 JS 决定切到哪一首再调 load。
 *
 * 封面以 JS 给的链接为准：Media3 加载封面时文件内嵌的封面（ID3 的 artworkData）优先于 artworkUri，
 * 不处理的话 updateMetadata 补上的封面会被内嵌的小图挡住。JS 没给封面时仍然用内嵌的。
 *
 * 会话直接用监听回调的参数，不会回头再问播放器，所以 addListener 要包一层：
 * 可用命令变化时（比如换了一首）补上切歌命令，否则上一首 / 下一首会从通知栏消失；metadata 同理。
 */
@OptIn(UnstableApi::class)
internal class RemoteControlPlayer(
  player: Player,
  private val onRemote: (action: String) -> Unit,
) : ForwardingPlayer(player) {

  private val listeners = IdentityHashMap<Player.Listener, Player.Listener>()

  override fun getAvailableCommands(): Player.Commands = withSkip(super.getAvailableCommands())

  override fun isCommandAvailable(command: Int): Boolean = command in SKIP_COMMANDS || super.isCommandAvailable(command)

  override fun seekToNext() = onRemote("next")

  override fun seekToNextMediaItem() = onRemote("next")

  override fun seekToPrevious() = onRemote("previous")

  override fun seekToPreviousMediaItem() = onRemote("previous")

  override fun getMediaMetadata(): MediaMetadata = preferArtworkUri(super.getMediaMetadata())

  override fun addListener(listener: Player.Listener) {
    val wrapped = synchronized(listeners) { listeners.getOrPut(listener) { Rewriting(listener) } }
    super.addListener(wrapped)
  }

  override fun removeListener(listener: Player.Listener) {
    val wrapped = synchronized(listeners) { listeners.remove(listener) } ?: listener
    super.removeListener(wrapped)
  }

  /**
   * 只改可用命令和 metadata 两个回调的参数，其余原样转发。
   *
   * 必须逐个写出来：Player.Listener 的方法都是 Java 的 default 方法，
   * Kotlin 的 `by delegate` 不会转发它们（javap 确认过），用了的话会话收不到任何其他事件。
   * Media3 给 Listener 加了新方法时这里也要补上。
   */
  @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
  private class Rewriting(private val d: Player.Listener) : Player.Listener {
    override fun onAvailableCommandsChanged(availableCommands: Player.Commands) =
      d.onAvailableCommandsChanged(withSkip(availableCommands))

    override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) =
      d.onMediaMetadataChanged(preferArtworkUri(mediaMetadata))

    override fun onEvents(player: Player, events: Player.Events) = d.onEvents(player, events)
    override fun onTimelineChanged(timeline: Timeline, reason: Int) = d.onTimelineChanged(timeline, reason)
    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = d.onMediaItemTransition(mediaItem, reason)
    override fun onTracksChanged(tracks: Tracks) = d.onTracksChanged(tracks)
    override fun onPlaylistMetadataChanged(mediaMetadata: MediaMetadata) = d.onPlaylistMetadataChanged(mediaMetadata)
    override fun onIsLoadingChanged(isLoading: Boolean) = d.onIsLoadingChanged(isLoading)
    override fun onLoadingChanged(isLoading: Boolean) = d.onLoadingChanged(isLoading)
    override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) =
      d.onTrackSelectionParametersChanged(parameters)
    override fun onPlayerStateChanged(playWhenReady: Boolean, playbackState: Int) =
      d.onPlayerStateChanged(playWhenReady, playbackState)
    override fun onPlaybackStateChanged(playbackState: Int) = d.onPlaybackStateChanged(playbackState)
    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) =
      d.onPlayWhenReadyChanged(playWhenReady, reason)
    override fun onPlaybackSuppressionReasonChanged(reason: Int) = d.onPlaybackSuppressionReasonChanged(reason)
    override fun onIsPlayingChanged(isPlaying: Boolean) = d.onIsPlayingChanged(isPlaying)
    override fun onRepeatModeChanged(repeatMode: Int) = d.onRepeatModeChanged(repeatMode)
    override fun onShuffleModeEnabledChanged(enabled: Boolean) = d.onShuffleModeEnabledChanged(enabled)
    override fun onPlayerError(error: PlaybackException) = d.onPlayerError(error)
    override fun onPlayerErrorChanged(error: PlaybackException?) = d.onPlayerErrorChanged(error)
    override fun onPositionDiscontinuity(reason: Int) = d.onPositionDiscontinuity(reason)
    override fun onPositionDiscontinuity(
      oldPosition: Player.PositionInfo,
      newPosition: Player.PositionInfo,
      reason: Int,
    ) = d.onPositionDiscontinuity(oldPosition, newPosition, reason)
    override fun onPlaybackParametersChanged(parameters: PlaybackParameters) = d.onPlaybackParametersChanged(parameters)
    override fun onSeekBackIncrementChanged(ms: Long) = d.onSeekBackIncrementChanged(ms)
    override fun onSeekForwardIncrementChanged(ms: Long) = d.onSeekForwardIncrementChanged(ms)
    override fun onMaxSeekToPreviousPositionChanged(ms: Long) = d.onMaxSeekToPreviousPositionChanged(ms)
    override fun onAudioSessionIdChanged(audioSessionId: Int) = d.onAudioSessionIdChanged(audioSessionId)
    override fun onAudioAttributesChanged(audioAttributes: AudioAttributes) = d.onAudioAttributesChanged(audioAttributes)
    override fun onVolumeChanged(volume: Float) = d.onVolumeChanged(volume)
    override fun onSkipSilenceEnabledChanged(enabled: Boolean) = d.onSkipSilenceEnabledChanged(enabled)
    override fun onDeviceInfoChanged(deviceInfo: DeviceInfo) = d.onDeviceInfoChanged(deviceInfo)
    override fun onDeviceVolumeChanged(volume: Int, muted: Boolean) = d.onDeviceVolumeChanged(volume, muted)
    override fun onVideoSizeChanged(videoSize: VideoSize) = d.onVideoSizeChanged(videoSize)
    override fun onSurfaceSizeChanged(width: Int, height: Int) = d.onSurfaceSizeChanged(width, height)
    override fun onRenderedFirstFrame() = d.onRenderedFirstFrame()
    override fun onCues(cues: List<Cue>) = d.onCues(cues)
    override fun onCues(cueGroup: CueGroup) = d.onCues(cueGroup)
    override fun onMetadata(metadata: Metadata) = d.onMetadata(metadata)
  }

  private companion object {
    val SKIP_COMMANDS = intArrayOf(
      COMMAND_SEEK_TO_NEXT,
      COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
      COMMAND_SEEK_TO_PREVIOUS,
      COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
    )

    fun withSkip(commands: Player.Commands): Player.Commands =
      commands.buildUpon().addAll(*SKIP_COMMANDS).build()

    fun preferArtworkUri(metadata: MediaMetadata): MediaMetadata =
      if (metadata.artworkUri == null || metadata.artworkData == null) metadata
      else metadata.buildUpon().setArtworkData(null, null).build()
  }
}
