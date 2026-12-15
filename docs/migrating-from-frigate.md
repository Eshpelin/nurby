# Moving from Frigate to Nurby

Nurby can import your cameras straight from your Frigate `config.yml`, so you
do not retype addresses and passwords. You can also run both side by side while
you try Nurby: importing never touches Frigate.

## Import your cameras

1. Open Nurby and choose **Add camera**, then the **From Frigate** tab.
2. Paste your `config.yml`. Your Nurby server reads it; nothing is sent anywhere else.
3. Review the preview. Each camera shows whether it is ready, already in Nurby,
   needs a value, or cannot be imported, and why.
4. If your config uses `{FRIGATE_RTSP_PASSWORD}`-style variables, Nurby asks
   for their values (Frigate reads them from its container environment, which
   Nurby cannot see). Enter them and choose **Use these values**.
5. Choose **Import**. Cameras that already exist (same name or same address)
   are skipped, so it is safe to run twice.

API users: `POST /api/cameras/import/frigate` with `{"config": "...", "apply": false}`
previews; set `apply` to true to import. Admin only.

## What comes across

| Frigate | Nurby |
|---|---|
| Camera name (`front_door`) | Display name (`Front Door`) |
| `ffmpeg.inputs` | The `detect` stream, or the first stream if none is marked |
| go2rtc restream (`rtsp://127.0.0.1:8554/name`) | The camera's real address from `go2rtc.streams` |
| Username and password in the URL | Separate credential fields, encrypted at rest |
| `enabled: false` | Imported disabled |
| `objects.track` | Detected classes for that camera |
| `record.enabled`, retention days | Recording on or off, retention days |

## What does not, and what to do instead

Nurby reports each of these in the preview rather than dropping it silently.

- **Zones and motion masks.** Nurby models them differently. Draw zones again in
  a rule's zone editor, and use privacy zones on the camera page for masks.
- **Separate record stream.** Nurby uses one stream per camera, so the detect
  stream is imported. Pick the stream you prefer before importing if the
  detect stream is a low-resolution substream.
- **go2rtc sources that are not plain RTSP or HTTP** (`exec:`, `homekit:`, and
  similar). These cannot be pulled directly. Add the camera by its own address.
- **Detector hardware (Coral and others) and MQTT.** Set up in Nurby's settings.
  Nurby has its own MQTT and Home Assistant integration; see
  [Home Assistant](integrations/home-assistant.md) and [MQTT](integrations/mqtt.md).

## What you gain, and what to check first

Nurby adds people and face recognition, cross-camera journeys, plain-language
search and questions, and rules with real-world actions. Before you switch for
good, confirm on your own cameras that detection quality and alert volume meet
your needs; run both for a week if you can. Frigate's hardware-accelerated
detector support and Nurby's CPU-first pipeline are different trade-offs, so
check performance on your hardware.
