# TrashScan — website demo

Flask website for waste classification, live camera recognition, recycling locations in Almaty, and collection plans.
The Telegram bot and private feedback data are excluded from this deployment.

## Render configuration

- Service: Web Service, Python 3, Free
- Build: `pip install -r requirements-render.txt && python download_model.py`
- Start: `gunicorn app:app --bind 0.0.0.0:$PORT --workers 1 --threads 2 --timeout 180`
- Environment: `MODEL_URL` = public HTTPS URL of the `model.keras` release asset;
  `USER_SALT` = a new random secret (use Render's generated value);
  `TF_NUM_INTRAOP_THREADS=1`, `TF_NUM_INTEROP_THREADS=1`, `OMP_NUM_THREADS=1`.

The model is downloaded at build time and verified against model.sha256.
Upload the active model.keras to a GitHub Release, not to the repository.
This export expects the fine-tuned keras_classifier model.

## Demo limitations

The free instance sleeps when idle and may need time to load the model after waking.
Uploaded photos and feedback statistics are temporary and disappear after a restart or sleep.
Plans and history are stored in the visitor's browser and depend on the site's origin.
Free-tier memory compatibility must be checked in the actual Render deployment.
