---
date: "2026-12-08"
status: "published"
title:
  zh: "先聚合，再合并"
  en: "Aggregate Before Joining"
summary:
  zh: "直接把商品表和支付表 JOIN，会让 GMV 从约 1,600 万虚增到约 2,031 万（+27%）。应先把多行表聚合到订单级，再合并。"
  en: "Joining the order items and payments tables directly inflates GMV from about 16 million to 20.31 million (+27%). Aggregate each table to one row per order before joining."
order: 1
---
