# -*- coding: utf-8 -*-
"""CI 现场生成的 android/build.gradle 注入阿里云 Maven 镜像优先，规避 Maven Central 429 限流。"""
p = 'android/build.gradle'
s = open(p, encoding='utf-8').read()
if 'maven.aliyun.com' not in s:
    mirror = ("        maven { url 'https://maven.aliyun.com/repository/public' }\n"
              "        maven { url 'https://maven.aliyun.com/repository/google' }\n")
    s = s.replace('        google()\n        mavenCentral()\n',
                  mirror + '        google()\n        mavenCentral()\n')
    open(p, 'w', encoding='utf-8').write(s)
print('maven mirror injected:', 'maven.aliyun.com' in open(p, encoding='utf-8').read())
