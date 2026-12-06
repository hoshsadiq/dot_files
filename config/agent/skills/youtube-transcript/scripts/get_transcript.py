#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["youtube-transcript-api>=1.0.0"]
# ///
"""
Extract transcript from a YouTube video.

Usage:
    uv run scripts/get_transcript.py <video_id_or_url> [--timestamps]
"""

import sys
import re
import argparse
from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import NoTranscriptFound


def extract_video_id(url_or_id: str) -> str:
    """Extract video ID from various YouTube URL formats or return as-is if already an ID."""
    patterns = [
        r"(?:youtube\.com/watch\?(?:[^\s#]*&)?v=|youtube\.com/(?:embed/|v/|shorts/|live/)|youtu\.be/)([a-zA-Z0-9_-]{11})",
        r"^([a-zA-Z0-9_-]{11})$",
    ]
    for pattern in patterns:
        match = re.search(pattern, url_or_id)
        if match:
            return match.group(1)
    raise ValueError(f"Could not extract video ID from: {url_or_id}")


def format_timestamp(seconds: float) -> str:
    """Convert seconds to HH:MM:SS or MM:SS format."""
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def get_transcript(video_id: str, with_timestamps: bool = False) -> str:
    """Fetch and format transcript for a YouTube video."""
    api = YouTubeTranscriptApi()
    try:
        transcript = api.fetch(video_id)
    except NoTranscriptFound:
        # Fall back to any available language
        transcript_list = api.list(video_id)
        first = next(iter(transcript_list))
        print(
            f"Note: English transcript not available. Using: {first.language} ({first.language_code})",
            file=sys.stderr,
        )
        transcript = first.fetch()

    if with_timestamps:
        lines = [
            f"[{format_timestamp(snippet.start)}] {snippet.text}"
            for snippet in transcript.snippets
        ]
    else:
        lines = [snippet.text for snippet in transcript.snippets]

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Get YouTube video transcript")
    parser.add_argument("video", help="YouTube video URL or video ID")
    parser.add_argument(
        "--timestamps", "-t", action="store_true", help="Include timestamps in output"
    )
    args = parser.parse_args()

    try:
        video_id = extract_video_id(args.video)
        transcript = get_transcript(video_id, with_timestamps=args.timestamps)
        print(transcript)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
