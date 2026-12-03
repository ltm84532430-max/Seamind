import importlib.metadata
import json
import pathlib
import runpy
import sys


def main():
    tool, entry, output, *args = sys.argv[1:]
    entry = pathlib.Path(entry)
    report = pathlib.Path(output)
    sys.argv = [str(entry), *args]
    sys.path.insert(0, str(entry.parent))

    if tool == "viztracer":
        from viztracer import VizTracer

        tracer = VizTracer(
            tracer_entries=80_000,
            verbose=0,
            log_func_args=False,
            log_func_retval=False,
        )
        tracer.start()
        try:
            runpy.run_path(str(entry), run_name="__main__")
        finally:
            tracer.stop()
            tracer.save(str(report))
        return

    import appmap

    if not appmap.enabled():
        raise RuntimeError("AppMap recording is disabled. Check the AppMap package and configuration.")
    recording = appmap.Recording()
    try:
        with recording:
            runpy.run_path(str(entry), run_name="__main__")
    finally:
        report.write_text(appmap.generation.dump(recording, {"name": entry.name}), encoding="utf-8")


if __name__ == "__main__":
    tool = sys.argv[1]
    try:
        version = importlib.metadata.version(tool)
    except importlib.metadata.PackageNotFoundError:
        sys.exit(f"The selected Python environment does not have {tool}. Install with: python -m pip install {tool}")
    pathlib.Path(sys.argv[3]).with_name("tool-version.txt").write_text(version, encoding="utf-8")
    main()
