from datetime import datetime
import os
import sqlite3
from flask import Flask, jsonify, render_template, request, session
from flask_socketio import SocketIO, emit, join_room, leave_room
from werkzeug.security import check_password_hash, generate_password_hash

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "palangga-j-boy-secret-key")

socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "users.db")

# rooms[room_name] = { socket_id: {"username": str, "in_call": bool} }
rooms = {}


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


init_db()


def remove_client_from_all_rooms(sid: str):
    for room_name in list(rooms.keys()):
        members = rooms[room_name]
        if sid in members:
            username = members[sid]["username"]
            was_in_call = members[sid]["in_call"]
            del members[sid]
            leave_room(room_name, sid=sid)

            if was_in_call:
                emit("peer_left_call", {"peerId": sid}, to=room_name)

            emit(
                "system_notice",
                {"message": f"{username} left '{room_name}'."},
                to=room_name,
            )

            if not members:
                del rooms[room_name]


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/me")
def api_me():
    user = session.get("username")
    return jsonify({"authenticated": bool(user), "username": user})


@app.route("/api/register", methods=["POST"])
def api_register():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""

    if len(username) < 2 or len(username) > 24:
        return jsonify({"error": "Username must be between 2 and 24 characters."}), 400
    if len(password) < 4:
        return jsonify({"error": "Password must be at least 4 characters."}), 400

    pw_hash = generate_password_hash(password)
    created_at = datetime.utcnow().isoformat()

    try:
        with get_db() as conn:
            conn.execute(
                "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                (username, pw_hash, created_at),
            )
            conn.commit()
    except sqlite3.IntegrityError:
        return jsonify({"error": "That username is already taken."}), 409

    session["username"] = username
    return jsonify({"authenticated": True, "username": username}), 201


@app.route("/api/login", methods=["POST"])
def api_login():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username and password are required."}), 400

    with get_db() as conn:
        row = conn.execute(
            "SELECT username, password_hash FROM users WHERE username = ?",
            (username,),
        ).fetchone()

    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid username or password."}), 401

    session["username"] = row["username"]
    return jsonify({"authenticated": True, "username": row["username"]})


@app.route("/api/logout", methods=["POST"])
def api_logout():
    session.pop("username", None)
    return jsonify({"authenticated": False})


@socketio.on("join_room")
def handle_join_room(data):
    sid = request.sid
    room = (data.get("room") or "global-palangga").strip()
    username = (session.get("username") or data.get("username") or "Guest").strip()

    remove_client_from_all_rooms(sid)
    join_room(room, sid=sid)

    rooms.setdefault(room, {})[sid] = {
        "username": username,
        "in_call": False,
    }

    emit(
        "system_notice",
        {"message": f"{username} joined '{room}'."},
        to=room,
    )


@socketio.on("chat_message")
def handle_chat_message(data):
    room = (data.get("room") or "global-palangga").strip()
    username = (session.get("username") or data.get("username") or "Guest").strip()
    message = (data.get("message") or "").strip()
    if not message:
        return

    emit(
        "chat_message",
        {
            "username": username,
            "message": message,
            "time": datetime.now().strftime("%H:%M:%S"),
        },
        to=room,
    )


@socketio.on("call_started")
def handle_call_started(data):
    sid = request.sid
    room = (data.get("room") or "global-palangga").strip()
    call_type = data.get("callType", "video")

    members = rooms.get(room, {})
    if sid in members:
        members[sid]["in_call"] = True

    active_peers = [
        {"sid": peer_sid, "username": info["username"]}
        for peer_sid, info in members.items()
        if peer_sid != sid and info["in_call"]
    ]

    emit(
        "room_peers",
        {"peers": active_peers, "callType": call_type},
        to=sid,
    )


@socketio.on("leave_call")
def handle_leave_call(data):
    sid = request.sid
    room = (data.get("room") or "").strip()
    members = rooms.get(room, {})
    if sid in members:
        members[sid]["in_call"] = False
    if room:
        emit("peer_left_call", {"peerId": sid}, to=room, include_self=False)


@socketio.on("webrtc_offer")
def handle_webrtc_offer(data):
    target = data.get("target")
    if not target:
        return
    payload = dict(data)
    payload["sender"] = request.sid
    emit("webrtc_offer", payload, to=target)


@socketio.on("webrtc_answer")
def handle_webrtc_answer(data):
    target = data.get("target")
    if not target:
        return
    payload = dict(data)
    payload["sender"] = request.sid
    emit("webrtc_answer", payload, to=target)


@socketio.on("webrtc_ice_candidate")
def handle_ice_candidate(data):
    target = data.get("target")
    if not target:
        return
    payload = dict(data)
    payload["sender"] = request.sid
    emit("webrtc_ice_candidate", payload, to=target)


@socketio.on("disconnect")
def handle_disconnect():
    remove_client_from_all_rooms(request.sid)


if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=5001, debug=True, allow_unsafe_werkzeug=True)
