"""Local CampusFind inference service. Requests carry public text or processed photo bytes."""
import argparse
import io
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

import torch
from PIL import Image
from transformers import AutoModel, AutoTokenizer, CLIPImageProcessor, CLIPVisionModelWithProjection

VERSION = "clip-b32+minilm-l6:v1"
TEXT = "sentence-transformers/all-MiniLM-L6-v2"
VISION = "openai/clip-vit-base-patch32"
TEXT_REV = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
VISION_REV = "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"


class Encoder:
    def __init__(self):
        self.tokenizer = AutoTokenizer.from_pretrained(TEXT, revision=TEXT_REV)
        self.text_model = AutoModel.from_pretrained(TEXT, revision=TEXT_REV).eval()
        self.processor = CLIPImageProcessor.from_pretrained(VISION, revision=VISION_REV)
        self.vision_model = CLIPVisionModelWithProjection.from_pretrained(VISION, revision=VISION_REV).eval()

    @torch.inference_mode()
    def encode(self, path, body):
        if path == "/text":
            tokens = self.tokenizer(body.decode("utf-8"), return_tensors="pt", truncation=True, max_length=256)
            mask = tokens.attention_mask.unsqueeze(-1)
            vector = (self.text_model(**tokens).last_hidden_state * mask).sum(1) / mask.sum(1).clamp(min=1)
        else:
            with Image.open(io.BytesIO(body)) as image:
                if image.width * image.height > 32_000_000:
                    raise ValueError("Image too large")
                pixels = self.processor(images=image.convert("RGB"), return_tensors="pt")
            vector = self.vision_model(**pixels).image_embeds
        return torch.nn.functional.normalize(vector)[0].tolist()


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path not in ("/text", "/image"):
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            limit = 8192 if self.path == "/text" else 8 * 1024 * 1024
            if not 0 < size <= limit:
                return self.send_error(413)
            self.connection.settimeout(15)
            vector = self.server.encoder.encode(self.path, self.rfile.read(size))
        except (ValueError, OSError, Image.DecompressionBombError):
            return self.send_error(400)
        payload = json.dumps({"embedding": vector, "version": VERSION}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8081)
    args = parser.parse_args()
    with HTTPServer((args.host, args.port), Handler) as server:
        server.encoder = Encoder()
        server.serve_forever()
