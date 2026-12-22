---
title: "install.sh lokal durchspielen (Docker Desktop, Debian-Container) und Regeln des Skripts"
summary: "Wie man install.sh samt Deinstallation unter Windows ohne Server prüft und welche Regeln es beim Ordner der Daten, beim zweiten Lauf und beim Entfernen einhält."
tags: ["docker","setup","ablauf","stolperfalle"]
updated: "2026-12-22T13:36:14.509Z"
---

# install.sh

## Regeln, die man leicht bricht
- Es läuft auch als `curl … | sh`: Rückfragen gehen über `/dev/tty`, ohne Terminal oder mit `--yes` gilt die Vorgabe.
- Wo die Daten liegen, entscheidet die erste Installation. Ein zweiter Lauf mit anderem `--storage` bricht ab, Tyto stünde sonst leer da.
- Eine vorhandene Installation findet es über das Label `com.docker.compose.project.working_dir`.
- `--uninstall` löscht im Datenordner nur die bekannten Unterordner und nur, wenn die Kennung `.tyto-storage` oder `secrets.json` da ist. Fremdes daneben (etwa Sicherungen) und Docker selbst bleiben. Ein neuer Unterordner der Daten gehört in die Liste in `uninstall`.
- Ein Pfad mit Doppelpunkt oder Leerzeichen bricht die Einbindung bzw. `.env`: `check_path` erlaubt nur `A-Za-z0-9/_.-` und keine Ordner des Systems.

## Durchspielen unter Docker Desktop
Der Stack läuft im Netz der Docker-VM. Ein Debian-Container mit dem Docker-Socket spielt den Server (`<repo>` mit Laufwerksbuchstaben und Schrägstrichen):
```bash
export MSYS_NO_PATHCONV=1
docker tag tyto:dev tyto:itest
docker run -d --name tyto-itest-box --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /opt/tyto-itest:/opt/tyto-itest \
  -v "<repo>:/src:ro" debian:13 sleep infinity
docker exec tyto-itest-box sh -c 'TYTO_SOURCE=file:///src sh /src/install.sh --dir /opt/tyto-itest/app --port 7180 --image tyto:itest'
```
- `/opt/tyto-itest` ist ein Pfad in der VM. Er muss im Debian-Container unter demselben Pfad eingebunden sein, sonst sieht das Skript andere Ordner als die Container des Stacks.
- Port 7180, weil 7080 dem Entwicklungs-Stack gehört. Erreichbar ist er nur aus der VM, also über `docker exec`.
- Rückfragen prüfen: `printf 'ja\n' | script -qec "sh /src/install.sh --uninstall" /dev/null`.
- Danach Box, Ordner in der VM (über einen Alpine-Container) und `tyto:itest` entfernen.
- shellcheck: `docker run --rm -v "<repo>:/mnt:ro" koalaman/shellcheck:stable -s sh /mnt/install.sh`.

Braucht der Versuch eine alte Installation, ist Docker-in-Docker sauberer: siehe „Umbenennung und Umzug bestehender Installationen".
