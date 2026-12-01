import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import '../recordings/models.dart';
import '../recordings/session_models.dart';
import 'draft.dart';
import 'document_import.dart';
import 'native_capture.dart';
import 'temp_files.dart';

const mobileCaptureDurationLimit = Duration(hours: 1);
typedef CaptureTimerFactory = Timer Function(
  Duration duration,
  void Function() callback,
);

/// Local day+hour default for new captures, e.g. `Recording 2026-10-06 14:30`.
/// The audio container (`format: 'm4a'`) stays a separate draft field.
String defaultCaptureName([DateTime? now]) {
  final at = now ?? DateTime.now();
  String two(int value) => value.toString().padLeft(2, '0');
  return 'Recording ${at.year.toString().padLeft(4, '0')}-${two(at.month)}-${two(at.day)} ${two(at.hour)}:${two(at.minute)}';
}

enum CapturePhase { idle, recording, ready, uploading, unknownOutcome, error }

enum _CaptureOperation { start, stop, import, upload }

typedef DraftUploader = Future<void> Function(
  RecordingDraft,
  CancelToken,
  void Function(int, int),
);

class CaptureController extends ChangeNotifier {
  CaptureController({
    required this.native,
    required this.importer,
    required this.files,
    required this.uploader,
    this.limit = mobileCaptureDurationLimit,
    this.timerFactory = Timer.new,
    DateTime Function()? clock,
  }) : clock = clock ?? DateTime.now {
    _interruption = native.interruptions.listen((_) {
      unawaited(stop());
    });
  }
  final NativeCapture native;
  final DocumentImport importer;
  final TempFiles files;
  final DraftUploader uploader;
  final Duration limit;
  final CaptureTimerFactory timerFactory;
  final DateTime Function() clock;
  CapturePhase phase = CapturePhase.idle;
  RecordingDraft? draft;
  CompanionFailure? failure;
  double progress = 0;
  bool busy = false;
  int _generation = 0;
  bool _disposed = false;
  bool _shuttingDown = false;
  String? _capturePath;
  Timer? _timer;
  Timer? _elapsedTicker;
  StreamSubscription<void>? _interruption;
  CancelToken? _cancellation;
  Future<void>? _active;
  _CaptureOperation? _activeKind;
  Future<void>? _clearInFlight;
  Future<void>? _shutdownInFlight;
  final Stopwatch _elapsed = Stopwatch();
  Duration get elapsed => _elapsed.elapsed;
  void _notify() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start() => _run(_CaptureOperation.start, () async {
    if (draft != null || phase == CapturePhase.recording) return;
    final generation = _generation;
    failure = null;
    final path = await files.createPath('m4a');
    _capturePath = path;
    try {
      await native.start(path);
      if (generation != _generation) {
        await native.cancel();
        await files.remove(path);
        return;
      }
      _elapsed
        ..reset()
        ..start();
      phase = CapturePhase.recording;
      _elapsedTicker = Timer.periodic(const Duration(seconds: 1), (_) {
        if (phase == CapturePhase.recording) _notify();
      });
      _timer = timerFactory(limit, () {
        unawaited(stop());
      });
    } catch (error) {
      await files.remove(path);
      _capturePath = null;
      if (generation == _generation) {
        phase = CapturePhase.error;
        failure = _safe(error);
      }
    }
  });
  Future<void> stop() => _run(_CaptureOperation.stop, () async {
    if (phase != CapturePhase.recording) return;
    _timer?.cancel();
    _elapsedTicker?.cancel();
    _elapsedTicker = null;
    _elapsed.stop();
    final generation = _generation;
    final path = _capturePath;
    try {
      final recorded = await native.stop();
      if (generation != _generation || path == null) return;
      if (recorded == null || recorded != path) {
        throw const CompanionFailure('CAPTURE_FAILED');
      }
      final bytes = await File(path).length();
      if (bytes == 0 || bytes > 50000000) {
        throw const CompanionFailure('INVALID_AUDIO');
      }
      draft = RecordingDraft(
        id: const Uuid().v4(),
        path: path,
        name: defaultCaptureName(clock()),
        format: 'm4a',
        bytes: bytes,
        durationSeconds: elapsed.inMilliseconds / 1000,
        isCapture: true,
      );
      phase = CapturePhase.ready;
    } catch (error) {
      try {
        await native.cancel();
      } catch (_) {
        // Still remove the app-owned partial file and report a safe failure.
      }
      if (path != null) {
        try {
          await files.remove(path);
        } catch (_) {
          // Startup orphan cleanup is the last recovery path for file errors.
        }
      }
      if (_capturePath == path) _capturePath = null;
      if (generation == _generation) {
        failure = _safe(error);
        phase = CapturePhase.error;
      }
    }
  });
  Future<void> onBackground() async {
    if (busy) await _active;
    await stop();
  }

  /// Renames the current draft in place, preserving id/path/bytes.
  /// Trims [name] and requires 1..255 chars; invalid values are ignored.
  /// Returns true when the draft name was updated.
  bool renameDraft(String name) {
    final current = draft;
    if (current == null || busy || phase == CapturePhase.unknownOutcome) {
      return false;
    }
    final trimmed = name.trim();
    final extension = RegExp(
      r'\.(mp3|wav|m4a|ogg|opus|oga)$',
      caseSensitive: false,
    );
    final baseName = current.isCapture
        ? trimmed
        : trimmed.replaceFirst(extension, '');
    final nextName = current.isCapture
        ? baseName
        : '$baseName.${current.format}';
    if (baseName.isEmpty || nextName.length > 255) return false;
    if (nextName == current.name) return true;
    draft = RecordingDraft(
      id: current.id,
      path: current.path,
      name: nextName,
      format: current.format,
      bytes: current.bytes,
      durationSeconds: current.durationSeconds,
      isCapture: current.isCapture,
    );
    _notify();
    return true;
  }

  /// Alias kept for readability at call sites.
  bool updateDraftName(String name) => renameDraft(name);

  Future<void> importAudio() => _run(_CaptureOperation.import, () async {
    if (draft != null || phase == CapturePhase.recording) return;
    final generation = _generation;
    failure = null;
    try {
      final picked = await importer.pick();
      if (picked == null || generation != _generation) return;
      final copied = await files.copyImport(picked);
      if (generation != _generation) {
        await files.remove(copied.path);
        return;
      }
      draft = copied;
      phase = CapturePhase.ready;
    } catch (error) {
      if (generation == _generation) {
        failure = _safe(error);
        phase = CapturePhase.error;
      }
    } finally {
      await importer.clearPickerCache();
    }
  });
  Future<void> upload({required bool consent}) =>
      _run(_CaptureOperation.upload, () async {
        if (!consent || draft == null) return;
        final current = draft!;
        final generation = _generation;
        failure = null;
        phase = CapturePhase.uploading;
        progress = 0;
        _cancellation = CancelToken();
        _notify();
        try {
          await uploader(current, _cancellation!, (sent, total) {
            if (generation == _generation && total > 0) {
              progress = sent / total;
              _notify();
            }
          });
          await files.remove(current.path);
          if (generation == _generation) {
            draft = null;
            _capturePath = null;
            phase = CapturePhase.idle;
          }
        } catch (error) {
          if (generation == _generation) {
            failure = _safe(error);
            phase = failure!.unknownOutcome
                ? CapturePhase.unknownOutcome
                : CapturePhase.ready;
          }
        } finally {
          _cancellation = null;
        }
      });

  /// Confirm a saved upload against the current app-owned draft.
  Future<void> reconcile({
    required Iterable<Recording> recordings,
    required Iterable<RecordingSession> sessions,
  }) async {
    final current = draft;
    final generation = _generation;
    if (current == null || busy) return;
    final confirmed = current.isCapture
        ? await _matchesSavedSession(current, sessions)
        : await _matchesSavedRecording(current, recordings);
    if (confirmed && generation == _generation && identical(draft, current)) {
      await discard();
    }
  }

  Future<bool> _matchesSavedRecording(
    RecordingDraft current,
    Iterable<Recording> recordings,
  ) async {
    final saved = recordings.where((item) => item.id == current.id).firstOrNull;
    if (saved == null ||
        saved.source != 'upload' ||
        saved.format.name != current.format ||
        saved.bytes != current.bytes) {
      return false;
    }
    return files.matchesAudio(current.path, current.bytes, saved.sha256);
  }

  Future<bool> _matchesSavedSession(
    RecordingDraft current,
    Iterable<RecordingSession> sessions,
  ) async {
    final saved = sessions.where((item) => item.id == current.id).firstOrNull;
    if (saved == null || saved.state != RecordingSessionState.ready) {
      return false;
    }
    final segments = await files.loadDraftSegments(
      draftId: current.id,
      sourcePath: current.path,
      sourceBytes: current.bytes,
    );
    if (segments == null || segments.length != saved.chunks.length) {
      return false;
    }
    try {
      await files.verifySavedSessionChunks(segments, saved.chunks);
      return true;
    } on FormatException {
      return false;
    }
  }

  Future<void> discard() async {
    if (busy) return;
    await clear();
  }

  Future<void> clear() async {
    final current = _clearInFlight;
    if (current != null) return current;
    final operation = _clearOnce();
    late final Future<void> tracked;
    tracked = operation.whenComplete(() {
      if (identical(_clearInFlight, tracked)) _clearInFlight = null;
    });
    _clearInFlight = tracked;
    return tracked;
  }

  Future<void> _clearOnce() async {
    _generation++;
    _timer?.cancel();
    _elapsedTicker?.cancel();
    _elapsedTicker = null;
    _elapsed.stop();
    _cancellation?.cancel();
    // A picker can stay open; its late result is rejected by generation.
    if (phase == CapturePhase.uploading ||
        phase == CapturePhase.recording ||
        _activeKind == _CaptureOperation.start ||
        _activeKind == _CaptureOperation.stop) {
      await _active;
      await native.cancel();
    }
    final paths = {if (draft != null) draft!.path, ?_capturePath};
    final draftId = draft?.isCapture == true ? draft?.id : null;
    if (draftId != null) await files.removeDraftSegments(draftId);
    for (final path in paths) {
      await files.remove(path);
    }
    draft = null;
    _capturePath = null;
    failure = null;
    phase = CapturePhase.idle;
    _notify();
  }

  Future<void> shutdown() {
    final current = _shutdownInFlight;
    if (current != null) return current;
    _shuttingDown = true;
    final operation = _shutdownOnce();
    _shutdownInFlight = operation;
    return operation;
  }

  Future<void> _shutdownOnce() async {
    try {
      await _interruption?.cancel();
    } catch (_) {
      // The recorder will still be disposed below.
    }
    _interruption = null;
    try {
      await clear();
    } finally {
      await native.dispose();
    }
  }

  Future<void> _run(
    _CaptureOperation kind,
    Future<void> Function() operation,
  ) async {
    if (busy || _disposed || _shuttingDown || _clearInFlight != null) return;
    busy = true;
    _notify();
    final pending = operation();
    _active = pending;
    _activeKind = kind;
    try {
      await pending;
    } finally {
      busy = false;
      _active = null;
      _activeKind = null;
      _notify();
    }
  }

  CompanionFailure _safe(Object error) => error is CompanionFailure
      ? error
      : const CompanionFailure('CAPTURE_FAILED');
  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    unawaited(shutdown());
    super.dispose();
  }
}
