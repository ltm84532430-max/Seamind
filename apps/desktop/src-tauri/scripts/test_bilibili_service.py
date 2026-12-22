#!/usr/bin/env python3
"""Unit tests for Seamind's Bilibili Python service (offline, zero network calls)."""

import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bilibili_service as bs  # noqa: E402


class TestBilibiliService(unittest.TestCase):
    def test_wbi_mixin_and_signing(self):
        img_key = "7cd084941338484aae1ad9425b84077c"
        sub_key = "4932caff0ff746eab6f01bf08b70ac45"
        mixin = bs.get_mixin_key(img_key, sub_key)
        self.assertEqual(mixin, "ea1db124af3c7062474693fa704f4ff8")
        signed = bs.sign_wbi_params(
            {"bvid": "BV1xx411c7mD", "cid": 12345, "bad": "a!b'c(d)e*"},
            img_key,
            sub_key,
            now_ts=1700000000,
        )
        self.assertEqual(signed["bad"], "abcde")
        self.assertEqual(signed["wts"], "1700000000")
        self.assertEqual(len(signed["w_rid"]), 32)

    def test_video_id_roundtrip(self):
        self.assertEqual(bs.format_bili_video_id("BV1xx411c7mD", 1), "bili:BV1xx411c7mD")
        self.assertEqual(bs.format_bili_video_id("BV1xx411c7mD", 3), "bili:BV1xx411c7mD:p3")
        self.assertEqual(bs.parse_bili_video_id("bili:BV1xx411c7mD"), ("BV1xx411c7mD", 1))
        self.assertEqual(bs.parse_bili_video_id("bili:BV1xx411c7mD:p4"), ("BV1xx411c7mD", 4))
        self.assertEqual(bs.parse_bili_video_id("BV1xx411c7mD"), ("BV1xx411c7mD", 1))
        with self.assertRaises(bs.BiliError):
            bs.parse_bili_video_id("not-a-bvid")

    def test_url_parsing(self):
        v = bs.parse_bilibili_url_target("https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=45.6")
        self.assertEqual(
            v,
            {
                "kind": "video",
                "bvid": "BV1xx411c7mD",
                "page": 2,
                "videoId": "bili:BV1xx411c7mD:p2",
                "startSeconds": 45,
            },
        )
        c = bs.parse_bilibili_url_target("https://space.bilibili.com/546195/video")
        self.assertEqual(c, {"kind": "channel", "channelId": "bili:mid:546195"})
        s = bs.parse_bilibili_url_target("https://space.bilibili.com/546195/lists/123456?type=season")
        self.assertEqual(s, {"kind": "playlist", "listId": "bili:season:546195:123456"})
        f = bs.parse_bilibili_url_target("https://space.bilibili.com/546195/favlist?fid=987654")
        self.assertEqual(f, {"kind": "playlist", "listId": "bili:fav:987654"})
        share = bs.parse_bilibili_url_target(
            "【加缪：在这荒诞的世界里，我只想做那个守住夏天的人】https://www.bilibili.com/video/BV1CQALzCEzA?vd_source=640999d4e4303fba08386974a05e6fa7"
        )
        self.assertEqual(
            share,
            {
                "kind": "video",
                "bvid": "BV1CQALzCEzA",
                "page": 1,
                "videoId": "bili:BV1CQALzCEzA",
                "startSeconds": 0,
            },
        )

    def test_dash_mpd_synthesis_produces_valid_xml(self):
        dash = {
            "duration": 185,
            "minBufferTime": 1.5,
            "video": [
                {
                    "id": 80,
                    "baseUrl": "http://upos-sz-mirrorcos.bilivideo.com/upgcxcode/v.m4s?a=1&b=2",
                    "backupUrl": ["https://upos-sz-mirrorali.bilivideo.com/v2.m4s?x=1"],
                    "bandwidth": 2400000,
                    "mimeType": "video/mp4",
                    "codecs": "avc1.640028",
                    "width": 1920,
                    "height": 1080,
                    "frameRate": "30",
                    "codecid": 7,
                    "SegmentBase": {"Initialization": "0-975", "indexRange": "976-1523"},
                },
                {
                    "id": 64,
                    "baseUrl": "https://upos-sz-mirrorcos.bilivideo.com/v720.m4s",
                    "bandwidth": 1200000,
                    "mimeType": "video/mp4",
                    "codecs": "avc1.64001f",
                    "width": 1280,
                    "height": 720,
                    "frameRate": "30",
                    "codecid": 7,
                    "SegmentBase": {"Initialization": "0-900", "indexRange": "901-1400"},
                },
            ],
            "audio": [
                {
                    "id": 30280,
                    "baseUrl": "https://upos-sz-mirrorcos.bilivideo.com/a.m4s?k=1&m=2",
                    "bandwidth": 192000,
                    "mimeType": "audio/mp4",
                    "codecs": "mp4a.40.2",
                    "SegmentBase": {"Initialization": "0-850", "indexRange": "851-1200"},
                }
            ],
        }
        mpd = bs.build_dash_mpd(dash, 185)
        self.assertIsNotNone(mpd)
        root = ET.fromstring(mpd)
        self.assertTrue(root.tag.endswith("MPD"))
        self.assertIn("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/v.m4s?a=1&amp;b=2", mpd)
        self.assertIn('height="1080"', mpd)
        self.assertIn('codecs="mp4a.40.2"', mpd)

    def test_duration_and_qr_svg(self):
        self.assertEqual(bs.parse_duration_text("12:34"), 754)
        self.assertEqual(bs.parse_duration_text("1:02:03"), 3723)
        svg_url = bs.render_qr_svg_data_url("https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1")
        if svg_url is not None:
            self.assertTrue(svg_url.startswith("data:image/svg+xml;charset=utf-8,"))

    def test_direct_opener_disables_all_proxies(self):
        import urllib.request

        # ProxyHandler({}) removes the default system/env ProxyHandler from OpenerDirector,
        # so zero proxy handlers remain active on DIRECT_OPENER.
        proxy_handlers = [
            h for h in bs.DIRECT_OPENER.handlers if isinstance(h, urllib.request.ProxyHandler)
        ]
        self.assertEqual(proxy_handlers, [])
        for scheme in ("http", "https"):
            for handler in bs.DIRECT_OPENER.handle_open.get(scheme, []):
                self.assertNotIsInstance(handler, urllib.request.ProxyHandler)

    def test_normalize_comment_item_extracts_emotes_pictures_and_subreplies(self):
        raw = {
            "rpid_str": "234567890123456789",
            "root_str": "0",
            "parent_str": "0",
            "mid": 546195,
            "like": 420,
            "rcount": 12,
            "ctime": 1700000123,
            "member": {
                "mid": "546195",
                "uname": "测试UP",
                "avatar": "http://i0.hdslb.com/bfs/face/up.jpg",
            },
            "up_action": {"like": True, "reply": False},
            "reply_control": {"location": "IP属地：上海", "time_desc": "2小时前发布"},
            "content": {
                "message": "太棒了[doge]",
                "emote": {
                    "[doge]": {"url": "http://i0.hdslb.com/bfs/emote/doge.png"}
                },
                "pictures": [
                    {
                        "img_src": "http://i0.hdslb.com/bfs/new_dyn/pic1.jpg",
                        "img_width": 800,
                        "img_height": 600,
                    }
                ],
            },
            "replies": [
                {
                    "rpid_str": "234567890123456790",
                    "root_str": "234567890123456789",
                    "parent_str": "234567890123456789",
                    "like": 5,
                    "ctime": 1700000200,
                    "member": {"mid": "999", "uname": "路人", "avatar": "//i1.hdslb.com/a.jpg"},
                    "content": {"message": "赞同！"},
                    "reply_control": {"location": "IP属地：北京"},
                }
            ],
        }
        item = bs.normalize_comment_item(raw, up_mid="546195", is_top=True)
        self.assertEqual(item["rpid"], "234567890123456789")
        self.assertTrue(item["isUp"])
        self.assertTrue(item["isTop"])
        self.assertTrue(item["upLiked"])
        self.assertEqual(item["location"], "上海")
        self.assertEqual(item["avatar"], "https://i0.hdslb.com/bfs/face/up.jpg")
        self.assertEqual(
            item["emotes"],
            [{"text": "[doge]", "url": "https://i0.hdslb.com/bfs/emote/doge.png"}],
        )
        self.assertEqual(len(item["pictures"]), 1)
        self.assertEqual(item["pictures"][0]["src"], "https://i0.hdslb.com/bfs/new_dyn/pic1.jpg")
        self.assertEqual(len(item["previewReplies"]), 1)
        self.assertEqual(item["previewReplies"][0]["location"], "北京")
        self.assertFalse(item["previewReplies"][0]["isUp"])

    def test_normalize_search_video_item_strips_html_and_parses_metadata(self):
        raw = {
            "bvid": "BV1CQALzCEzA",
            "mid": 546195,
            "author": "派蒙科普",
            "title": "【千禧年难题】<em class=\"keyword\">AI</em>真把BSD猜想证出来了？ &amp; 解析",
            "pic": "//i0.hdslb.com/bfs/archive/sample.jpg",
            "play": 18400,
            "video_review": 16,
            "duration": "2:43:06",
            "pubdate": 1700001000,
        }
        norm = bs.normalize_search_video_item(raw)
        self.assertIsNotNone(norm)
        assert norm is not None
        self.assertEqual(norm["videoId"], "bili:BV1CQALzCEzA")
        self.assertEqual(norm["channelId"], "bili:mid:546195")
        self.assertEqual(norm["title"], "【千禧年难题】AI真把BSD猜想证出来了？ & 解析")
        self.assertEqual(norm["thumbnailUrl"], "https://i0.hdslb.com/bfs/archive/sample.jpg")
        self.assertEqual(norm["durationSeconds"], 9786)
        self.assertEqual(norm["viewCount"], 18400)
        self.assertEqual(norm["danmakuCount"], 16)

    def test_normalize_channel_collections_payload_parses_seasons_and_series(self):
        payload = {
            "items_lists": {
                "page": {"page_num": 1, "page_size": 20, "total": 2},
                "seasons_list": [
                    {
                        "meta": {
                            "season_id": 1001,
                            "name": "工业简史",
                            "description": "硬核工业史系列",
                            "cover": "http://i0.hdslb.com/bfs/archive/s1.jpg",
                            "total": 7,
                            "ptime": 1700001000,
                        },
                        "archives": [],
                    }
                ],
                "series_list": [
                    {
                        "meta": {
                            "series_id": 2002,
                            "name": "数学人物志",
                            "description": "",
                            "total": 8,
                            "mtime": 1700002000,
                        },
                        "archives": [{"pic": "//i1.hdslb.com/bfs/archive/s2.jpg"}],
                    }
                ],
            }
        }
        res = bs.normalize_channel_collections_payload("3461577801992435", payload, 1, 20)
        self.assertEqual(res["total"], 2)
        self.assertFalse(res["hasMore"])
        self.assertEqual(len(res["items"]), 2)
        self.assertEqual(res["items"][0]["listId"], "bili:season:3461577801992435:1001")
        self.assertEqual(res["items"][0]["coverUrl"], "https://i0.hdslb.com/bfs/archive/s1.jpg")
        self.assertEqual(res["items"][1]["listId"], "bili:series:3461577801992435:2002")
        self.assertEqual(res["items"][1]["coverUrl"], "https://i1.hdslb.com/bfs/archive/s2.jpg")


if __name__ == "__main__":
    unittest.main()
