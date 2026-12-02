import os
import json
import logging

logger = logging.getLogger(__name__)

# 默认AI模型配置(JSON格式)
AI_MODELS_CONFIG = {
    "openai": [
        "gpt-4o",
        "gpt-4o-mini",
        "gpt-4.1",
        "gpt-4.1-mini",
        "gpt-4.1-nano",
        "gpt-5",
        "gpt-5-mini",
        "o3-mini",
        "o4-mini"
    ],
    "openai_oauth": [
        "gpt-5.3-codex",
        "gpt-5.2-codex",
        "gpt-5.1-codex-mini",
        "gpt-5.1",
        "gpt-5"
    ],
    "claude": [
        "claude-sonnet-4-20250514",
        "claude-3-7-sonnet-latest",
        "claude-3-5-sonnet-latest",
        "claude-3-5-haiku-latest",
        "claude-3-opus-latest"
    ],
    "gemini": [
        "gemini-2.5-pro",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
        "gemini-1.5-pro"
    ],
    "deepseek": [
        "deepseek-chat",
        "deepseek-reasoner"
    ],
    "qwen": [
        "qwen-max",
        "qwen-plus",
        "qwen-turbo",
        "qwen-long",
        "qwq-plus",
        "qwen-vl-max"
    ],
    "grok": [
        "grok-3",
        "grok-3-mini",
        "grok-3-beta",
        "grok-3-fast-beta",
        "grok-2-latest"
    ],
    "openrouter": [
        "openai/gpt-4o-mini",
        "anthropic/claude-sonnet-4",
        "google/gemini-2.5-flash",
        "deepseek/deepseek-chat-v3-0324",
        "meta-llama/llama-4-maverick"
    ],
    "siliconflow": [
        "deepseek-ai/DeepSeek-V3",
        "deepseek-ai/DeepSeek-R1",
        "Qwen/Qwen2.5-72B-Instruct",
        "Qwen/Qwen2.5-7B-Instruct"
    ],
    "moonshot": [
        "kimi-k2-0711-preview",
        "moonshot-v1-8k",
        "moonshot-v1-32k",
        "moonshot-v1-128k"
    ],
    "zhipu": [
        "glm-4-plus",
        "glm-4-air",
        "glm-4-flash",
        "glm-z1-flash"
    ],
    "doubao": [
        "doubao-1-5-pro-32k-250115",
        "doubao-1-5-lite-32k-250115"
    ],
    "groq": [
        "llama-3.3-70b-versatile",
        "llama-3.1-8b-instant",
        "qwen-qwq-32b"
    ],
    "mistral": [
        "mistral-large-latest",
        "mistral-small-latest"
    ],
    "ollama": [
        "qwen2.5:7b",
        "llama3.2:latest",
        "deepseek-r1:8b"
    ],
    "custom": []
}

# 汇总时间列表
SUMMARY_TIMES_CONTENT = """00:00
00:30
01:00
01:30
02:00
02:30
03:00
03:30
04:00
04:30
05:00
05:30
06:00
06:30
07:00
07:30
08:00
08:30
09:00
09:30
10:00
10:30
11:00
11:30
12:00
12:30
13:00
13:30
14:00
14:30
15:00
15:30
16:00
16:30
17:00
17:30
18:00
18:30
19:00
19:30
20:00
20:30
21:00
21:30
22:00
22:30
23:00
23:30
23:50"""

# 延迟时间列表
DELAY_TIMES_CONTENT = """1
2
3
4
5
6
7
8
9
10"""

# 最大媒体大小列表
MAX_MEDIA_SIZE_CONTENT = """1
2
3
4
5
6
7
8
9
10
15
20
25
30
35
40
45
50
55
60
65
70
75
80
85
90
95
100
150
200
250
300
350
400
450
500
550
600
650
700
750
800
850
900
950
1024
2048
"""

MEDIA_EXTENSIONS_CONTENT = """无扩展名
jpg
jpeg
png
gif
bmp
webp
tiff
raw
heic
svg
mp4
avi
mkv
mov
wmv
flv
webm
m4v
mpeg
mpg
3gp
rmvb
mp3
wav
ogg
m4a
aac
flac
wma
opus
mid
midi
txt
doc
docx
pdf
xls
xlsx
ppt
pptx
csv
rtf
odt
zip
rar
7z
tar
gz
bz2
exe
apk
iso
bin
json
xml
html
css
js
py
"""


def create_default_configs():
    """创建默认配置文件"""
    config_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'config')
    os.makedirs(config_dir, exist_ok=True)

    # 定义默认配置内容
    default_configs = {
        'summary_times.txt': SUMMARY_TIMES_CONTENT,
        'delay_times.txt': DELAY_TIMES_CONTENT,
        'max_media_size.txt': MAX_MEDIA_SIZE_CONTENT,
        'media_extensions.txt': MEDIA_EXTENSIONS_CONTENT,
    }

    # 检查并创建每个配置文件
    for filename, content in default_configs.items():
        file_path = os.path.join(config_dir, filename)
        if not os.path.exists(file_path):
            with open(file_path, 'w', encoding='utf-8') as f:
                f.write(content.strip())
            logger.info(f"Created {filename}")
    
    # 创建JSON格式的AI模型配置文件
    json_config_path = os.path.join(config_dir, 'ai_models.json')
    if not os.path.exists(json_config_path):
        try:
            with open(json_config_path, 'w', encoding='utf-8') as f:
                json.dump(AI_MODELS_CONFIG, f, ensure_ascii=False, indent=4)
            logger.info("Created ai_models.json")
        except Exception as e:
            logger.error(f"创建 ai_models.json 失败: {e}") 