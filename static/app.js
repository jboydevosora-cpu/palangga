document.addEventListener("DOMContentLoaded", function () {
    const socket = io();
    const rtcConfig = {
        iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
        ]
    };

    const navItems = document.querySelectorAll(".nav-item");
    const workspace = document.querySelector("#workspace");

    let currentPage = "chat";
    let currentRoom = "global-palangga";
    let currentUser = "J Boy";
    let localStream = null;
    let peerConnection = null;
    let micEnabled = true;
    let camEnabled = true;
    const chatHistory = [];

    function escapeHtml(str) {
        return String(str)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    function renderChatMessages() {
        const list = document.getElementById("chatMessages");
        if (!list) return;
        list.innerHTML = chatHistory
            .map(
                (m) =>
                    `<div class="chat-msg"><strong>${escapeHtml(m.username)}</strong> <span class="chat-time">${escapeHtml(m.time)}</span><p>${escapeHtml(m.message)}</p></div>`
            )
            .join("");
        list.scrollTop = list.scrollHeight;
    }

    function attachMediaStreams() {
        const localVideo = document.getElementById("localVideo");
        const remoteVideo = document.getElementById("remoteVideo");
        const remoteAudio = document.getElementById("remoteAudio");
        if (localVideo && localStream) {
            localVideo.srcObject = localStream;
        }
        if (peerConnection && peerConnection.remoteStreams && peerConnection.remoteStreams[0]) {
            if (remoteVideo) remoteVideo.srcObject = peerConnection.remoteStreams[0];
            if (remoteAudio) remoteAudio.srcObject = peerConnection.remoteStreams[0];
        }
    }

    function createPeerConnection() {
        if (peerConnection) return peerConnection;
        const pc = new RTCPeerConnection(rtcConfig);
        pc.remoteStreams = [];

        if (localStream) {
            localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
        }

        pc.ontrack = (event) => {
            pc.remoteStreams = event.streams;
            attachMediaStreams();
        };

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit("webrtc_ice_candidate", {
                    room: currentRoom,
                    candidate: event.candidate
                });
            }
        };

        peerConnection = pc;
        return pc;
    }

    async function startCall(withVideo) {
        try {
            localStream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: withVideo
            });
            micEnabled = true;
            camEnabled = withVideo;
            attachMediaStreams();

            const pc = createPeerConnection();
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);

            socket.emit("webrtc_offer", {
                room: currentRoom,
                caller: currentUser,
                callType: withVideo ? "video" : "voice",
                offer
            });
            setCallStatus(`Calling in ${withVideo ? "Video" : "Voice"} mode...`);
        } catch (err) {
            setCallStatus(`Media error: ${err.message}`);
        }
    }

    function hangUp(notifyPeer = true) {
        if (notifyPeer) {
            socket.emit("call_ended", { room: currentRoom });
        }
        if (peerConnection) {
            peerConnection.close();
            peerConnection = null;
        }
        if (localStream) {
            localStream.getTracks().forEach((t) => t.stop());
            localStream = null;
        }
        const localVideo = document.getElementById("localVideo");
        const remoteVideo = document.getElementById("remoteVideo");
        if (localVideo) localVideo.srcObject = null;
        if (remoteVideo) remoteVideo.srcObject = null;
        setCallStatus("Call ended.");
    }

    function setCallStatus(text) {
        const el = document.getElementById("callStatus");
        if (el) el.textContent = text;
    }

    const pages = {
        chat: () => `
            <h1>Global Chat</h1>
            <div class="room-bar">
                <input id="userInput" type="text" value="${escapeHtml(currentUser)}" placeholder="Your name" />
                <input id="roomInput" type="text" value="${escapeHtml(currentRoom)}" placeholder="Room name" />
                <button id="joinRoomBtn" type="button">Join Room</button>
            </div>
            <div id="chatMessages" class="chat-messages"></div>
            <form id="chatForm" class="chat-form">
                <input id="chatInput" type="text" placeholder="Message room ${escapeHtml(currentRoom)}..." autocomplete="off" />
                <button type="submit">Send</button>
            </form>
        `,
        voice: () => `
            <h1>Voice Calls</h1>
            <p id="callStatus">Room: ${escapeHtml(currentRoom)} — Ready for voice call.</p>
            <div class="call-actions">
                <button id="startVoiceBtn" type="button">Start Voice Call</button>
                <button id="muteBtn" type="button">${micEnabled ? "Mute Mic" : "Unmute Mic"}</button>
                <button id="hangupBtn" type="button">Hang Up</button>
            </div>
            <audio id="remoteAudio" autoplay playsinline></audio>
        `,
        video: () => `
            <h1>Video Calls</h1>
            <p id="callStatus">Room: ${escapeHtml(currentRoom)} — Ready for video call.</p>
            <div class="call-actions">
                <button id="startVideoBtn" type="button">Start Video Call</button>
                <button id="muteBtn" type="button">${micEnabled ? "Mute Mic" : "Unmute Mic"}</button>
                <button id="camBtn" type="button">${camEnabled ? "Stop Cam" : "Start Cam"}</button>
                <button id="hangupBtn" type="button">Hang Up</button>
            </div>
            <div class="video-stage">
                <video id="localVideo" autoplay playsinline muted></video>
                <video id="remoteVideo" autoplay playsinline></video>
            </div>
        `
    };

    function bindPageEvents(pageName) {
        if (pageName === "chat") {
            renderChatMessages();
            const joinBtn = document.getElementById("joinRoomBtn");
            const userInput = document.getElementById("userInput");
            const roomInput = document.getElementById("roomInput");
            const chatForm = document.getElementById("chatForm");
            const chatInput = document.getElementById("chatInput");

            joinBtn?.addEventListener("click", () => {
                currentUser = (userInput?.value || "Guest").trim();
                currentRoom = (roomInput?.value || "global-palangga").trim();
                socket.emit("join_room", { room: currentRoom, username: currentUser });
            });

            chatForm?.addEventListener("submit", (e) => {
                e.preventDefault();
                const text = (chatInput?.value || "").trim();
                if (!text) return;
                socket.emit("chat_message", {
                    room: currentRoom,
                    username: currentUser,
                    message: text
                });
                chatInput.value = "";
            });
        }

        if (pageName === "voice" || pageName === "video") {
            attachMediaStreams();
            document.getElementById("startVoiceBtn")?.addEventListener("click", () => startCall(false));
            document.getElementById("startVideoBtn")?.addEventListener("click", () => startCall(true));
            document.getElementById("hangupBtn")?.addEventListener("click", () => hangUp(true));

            document.getElementById("muteBtn")?.addEventListener("click", (e) => {
                const track = localStream?.getAudioTracks()[0];
                if (!track) return;
                micEnabled = !micEnabled;
                track.enabled = micEnabled;
                e.target.textContent = micEnabled ? "Mute Mic" : "Unmute Mic";
            });

            document.getElementById("camBtn")?.addEventListener("click", (e) => {
                const track = localStream?.getVideoTracks()[0];
                if (!track) return;
                camEnabled = !camEnabled;
                track.enabled = camEnabled;
                e.target.textContent = camEnabled ? "Stop Cam" : "Start Cam";
            });
        }
    }

    function switchPage(pageName) {
        if (!pages[pageName] || !workspace) return;
        currentPage = pageName;
        navItems.forEach((nav) => nav.classList.toggle("active", nav.dataset.page === pageName));
        workspace.innerHTML = pages[pageName]();
        bindPageEvents(pageName);
    }

    navItems.forEach((item) => {
        item.addEventListener("click", (e) => {
            e.preventDefault();
            switchPage(item.dataset.page);
        });
    });

    socket.on("connect", () => {
        socket.emit("join_room", { room: currentRoom, username: currentUser });
    });

    socket.on("chat_message", (data) => {
        chatHistory.push(data);
        if (currentPage === "chat") renderChatMessages();
    });

    socket.on("system_notice", (data) => {
        chatHistory.push({
            username: "Palangga",
            message: data.message,
            time: new Date().toLocaleTimeString()
        });
        if (currentPage === "chat") renderChatMessages();
    });

    socket.on("webrtc_offer", async ({ offer, caller, callType }) => {
        const wantsVideo = callType === "video";
        switchPage(wantsVideo ? "video" : "voice");
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: wantsVideo });
        attachMediaStreams();
        const pc = createPeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc_answer", { room: currentRoom, answer });
        setCallStatus(`Connected with ${caller || "peer"}.`);
    });

    socket.on("webrtc_answer", async ({ answer }) => {
        if (peerConnection) {
            await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
            setCallStatus("Call connected.");
        }
    });

    socket.on("webrtc_ice_candidate", async ({ candidate }) => {
        if (peerConnection && candidate) {
            await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
        }
    });

    socket.on("call_ended", () => {
        hangUp(false);
    });

    switchPage("chat");
});
