from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..infrastructure.live import hub

router = APIRouter()


@router.websocket("/ws")
async def ws(socket: WebSocket) -> None:
    await hub.connect(socket)
    try:
        while True:
            await socket.receive_text()  # keepalive pings from the client
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(socket)
