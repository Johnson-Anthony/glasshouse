#!/bin/bash
# Writes two private-bus configs: bus-bare.conf (nothing can be activated) and
# bus-full.conf (the a11y bus, xdg-desktop-portal and its gtk backend can).
S="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$S/svc-bare" "$S/svc-full"
for f in org.a11y.Bus org.freedesktop.portal.Desktop org.freedesktop.impl.portal.desktop.gtk; do
  grep -v '^SystemdService=' "/usr/share/dbus-1/services/$f.service" > "$S/svc-full/$f.service"
done
for kind in bare full; do
  cat > "$S/bus-$kind.conf" <<EOF
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <keep_umask/>
  <listen>unix:dir=/run/user/1000/gh54</listen>
  <auth>EXTERNAL</auth>
  <servicedir>$S/svc-$kind</servicedir>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
EOF
done
echo ok
