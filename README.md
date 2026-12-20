# homelab

My home network, what I've built on top of it, and what I'm learning next.

My other main project: [mainline Linux on a Samsung Galaxy Tab A8](https://github.com/jjbrendes-cyber/gta8-mainline), which has the USB networking, the IPv6 link-local fallback, the Wi-Fi driver and the network watchdog mentioned below.

I'm teaching myself networking on the side of a full-time job. I use AI coding agents for the software: they write most of the code, and I decide what to build, test it on the real hardware, and work through whatever breaks.

## The physical network

What's plugged into what. A scan of the network found 22 devices. Only two of them are wired.

```mermaid
flowchart TB
  internet((Internet)) --> router["ISP router (Calix)<br/>Wi-Fi, NAT, DHCP"]
  router -- "long Ethernet run" --> switch["Basement switch"]
  switch --> desktop["Home desktop<br/>runs 0ne1 + music server"]
  switch --> xbox["Xbox One"]
  router -.-|Wi-Fi| sat["Mesh satellite (Calix)"]
  router -.-|Wi-Fi| tvs["TVs + streamers (7)<br/>3 Roku TVs, 3 Google TV boxes, Fire TV"]
  router -.-|Wi-Fi| smart["Smart home (6)<br/>Echo, 3D printer, IoT gadgets"]
  router -.-|Wi-Fi| phones["Phones + tablets"]
```

Solid lines are Ethernet. Dashed lines are Wi-Fi (from the router or its mesh satellite).

## The logical network: Tailscale on top

Tailscale builds an encrypted WireGuard mesh between my devices, wherever they are. The home desktop is the hub.

```mermaid
flowchart LR
  subgraph tailnet["Tailnet (WireGuard mesh)"]
    desktop["Home desktop<br/>exit node"]
    laptop["Linux laptop"]
    phone["iPhone"]
    tablet["Samsung tablet"]
    truck["Truck head unit<br/>own LTE SIM"]
  end
  laptop -- "Remote Desktop (RDP)" --> desktop
  phone -- "web apps, exit node" --> desktop
  tablet --> desktop
  truck --> desktop
```

- **Nothing is port-forwarded.** Every service on the desktop listens only on `127.0.0.1`. Tailscale Serve sits in front as a reverse proxy and publishes them over HTTPS to devices on my tailnet, and nobody else. Remote Desktop's port 3389 never faces the internet.
- **Exit node.** My phone can send all of its traffic out through home.
- **It checks who's asking.** 0ne1 runs `tailscale whois` on every incoming connection. My phone gets full access. Any other device on the tailnet gets guest access.

## What 0ne1 talks to

0ne1 is my home hub. It runs on the desktop and talks to almost every screen in the house, each one in its own protocol:

| Device | Protocol | Port |
|---|---|---|
| 3 Roku TVs | Roku External Control Protocol (HTTP) | 8060 |
| 3 Google TV boxes + Fire TV | ADB over the network | 5555 |
| Chromecasts built into the Google TV boxes | Google Cast (TLS), for casting music | 8009 |
| Bambu P1S 3D printer | MQTT over TLS (status only, read-only) | 8883 |
| Music server (Navidrome) | Subsonic API, localhost only | 4533 |
| The whole network | Reads the PC's ARP / neighbor table to see what's online | n/a |

0ne1 itself stays private because it also handles accounts and keys. Two small, self-contained pieces of it are in [`code/`](code/):

- [`bambu-mqtt.js`](code/bambu-mqtt.js) is a tiny MQTT 3.1.1 client written from scratch. It builds the CONNECT, SUBSCRIBE, PUBLISH and PINGREQ packets byte by byte, reads the printer's status reports over TLS on port 8883, and reconnects when the printer drops. It never sends print commands. The printer's access code is read at run time from Bambu Studio's own settings, so it isn't stored anywhere.
- [`roku-ecp.js`](code/roku-ecp.js) controls Roku TVs with plain HTTP POSTs to port 8060.

## Problems I've worked through

- **USB link that kept dying.** My tablet shares a network connection with my PC over USB. After rough boots, Windows got no answer from DHCP and gave itself a 169.254 address. Instead of fixing DHCP every time, the test scripts fall back to IPv6 link-local addresses, which need no server. A 75 MB upload went from crawling over the VPN to under a minute over the cable. Details are in my [tablet repo](https://github.com/jjbrendes-cyber/gta8-mainline).
- **Remote desktop with no wallpaper.** My Linux Remote Desktop client (FreeRDP) asks Windows not to send the desktop background, to save bandwidth. The PC side was fine. The fix is a client flag (`+wallpaper`).
- **Tablet that has to stay online.** A watchdog pings the default gateway, checks the VPN, and reboots the tablet if it's been offline for 15 minutes.

## What's next: VLANs

Right now everything on Wi-Fi sits on one flat network, so a cheap smart plug can see my desktop. The plan is to split it up:

| VLAN | Name | What's on it |
|---|---|---|
| 10 | Servers | Home desktop |
| 20 | Family | Phones, laptops, tablets |
| 30 | IoT | TVs, streamers, smart home, 3D printer |
| 40 | Guest | Visitors, internet only |

The rules: IoT devices can't start connections to Family or Servers. The desktop can still reach the IoT VLAN on the few ports 0ne1 needs (8060, 5555, 8009, 8883). Guests only get the internet.

I'll build it on lab gear first (used Cisco Catalyst switches and an ISR router), then bring it home. Along the way: Cisco CCST Networking, then CCNA 2.0.
