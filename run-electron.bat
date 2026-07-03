@echo off
set ELECTRON_RUN_AS_NODE=
set ELECTRON_DISABLE_GPU=1
set LIBGL_ALWAYS_SOFTWARE=1
set GALLIUM_DRIVER=softpipe
node_modules\.bin\electron.cmd --disable-gpu --no-sandbox --disable-gpu-sandbox --in-process-gpu .
