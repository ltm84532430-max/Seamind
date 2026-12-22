"""One query in the installed nlm environment. stdout is a UTF-8 JSON-lines pipe."""
import contextlib
import json
import sys
import time


def emit(**frame):
    print(json.dumps(frame, ensure_ascii=False), file=sys.__stdout__, flush=True)


def main():
    request = json.load(sys.stdin)
    try:
        from notebooklm_tools.cli.utils import get_client
        from notebooklm_tools.services.chat import query
    except ImportError:
        # Only an explicit pre-request failure may fall back to the CLI.
        emit(unsupported=True)
        return

    with get_client(request.pop("profile", None)) as client:
        extract = getattr(client, "_extract_answer_from_chunk", None)
        if callable(extract):
            # nlm 0.21 returns cumulative answers. Keep its own parser, recovery
            # and citation handling intact. Never forward intermediate reasoning.
            last_answer = ""
            last_sent = 0.0

            def observe(*args, **kwargs):
                nonlocal last_answer, last_sent
                chunk = extract(*args, **kwargs)
                if isinstance(chunk, tuple) and len(chunk) >= 2 and chunk[1] is True:
                    answer = chunk[0]
                    now = time.monotonic()
                    if (isinstance(answer, str) and answer and now - last_sent >= 0.09
                            and answer != last_answer):
                        # Normally only the suffix is new. A correction must
                        # replace the whole preview, even when it is shorter.
                        if last_answer and answer.startswith(last_answer):
                            emit(delta=answer[len(last_answer):])
                        else:
                            emit(partial=answer)
                        last_answer = answer
                        last_sent = now
                return chunk

            try:
                client._extract_answer_from_chunk = observe
            except (AttributeError, TypeError):
                pass  # Other client versions can still return the complete answer.

        result = query(client, **request)
        emit(result=result)


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        try:
            main()
        except Exception as exc:
            emit(error=str(getattr(exc, "user_message", None) or exc)[:480])
