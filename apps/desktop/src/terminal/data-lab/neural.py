"""Small PyTorch models. Import torch only for an explicit neural run."""

import numpy as np
from models import scores, make_transform


def fit_net(key, X, y, tr, va, te, c, labels, notify):
    import torch
    from torch import nn

    seed = c["seed"]
    torch.manual_seed(seed)
    torch.set_num_threads(1)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats()
    pre = make_transform(X, c)
    pre.fit(X.iloc[tr])
    matrix = pre.transform(X).astype("float32")
    n, d = matrix.shape
    w, h = c["window"], c["hidden"]
    if not 1 <= h <= 512 or not 1 <= c["epochs"] <= 300 or not 0 < c["lr"] <= 1:
        raise ValueError("请检查网络参数")
    if key != "mlp" and (not c["order"] or not 2 <= w <= min(120, len(tr))):
        raise ValueError("CNN / LSTM 需要时间排序且窗口不能大于训练集")
    if h * d > 2000000 or (key != "mlp" and w * d > 100000):
        raise ValueError("输入维度过大")
    features = torch.from_numpy(matrix)
    if key != "mlp":
        # Left padding only. Each window ends at the observation being predicted.
        features = nn.functional.pad(features, (0, 0, w - 1, 0)).unfold(0, w, 1)
        if key == "lstm":
            features = features.transpose(1, 2)
    ytrue = torch.as_tensor(y, dtype=torch.long if labels else torch.float32)
    if not labels:
        ytrue = ytrue.reshape(-1, 1)

    class Last(nn.Module):
        def forward(self, output):
            return output[0][:, -1, :]

    layers = {
        "mlp": lambda: [nn.Linear(d, h), nn.ReLU()],
        "cnn": lambda: [
            nn.Conv1d(d, h, 3, padding=1),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
        ],
        "lstm": lambda: [nn.LSTM(d, h, batch_first=True), Last()],
    }[key]()
    net = nn.Sequential(*layers, nn.Linear(h, len(labels) or 1)).to(device)
    criterion = nn.CrossEntropyLoss() if labels else nn.MSELoss()
    opt = (
        torch.optim.Adam(net.parameters(), lr=c["lr"])
        if c["optimizer"] == "adam"
        else torch.optim.SGD(
            net.parameters(),
            lr=c["lr"],
            momentum=0.9 if c["optimizer"] == "momentum" else 0.0,
        )
    )

    def forward(idx):
        return net(features[idx].to(device))

    def evaluate(idx):
        net.eval()
        with torch.no_grad():
            logits = torch.cat(
                [forward(idx[j : j + 128]).cpu() for j in range(0, len(idx), 128)]
            )
            loss = criterion(logits, ytrue[idx]).item()
            return (
                loss,
                (logits.argmax(1) if labels else logits.flatten()).numpy(),
                logits,
            )

    rng = np.random.default_rng(seed)
    curve = []
    best = float("inf")
    for epoch in range(1, c["epochs"] + 1):
        net.train()
        total = 0.0
        indices = rng.permutation(tr)
        for j in range(0, len(tr), 64):
            ix = indices[j : j + 64]
            opt.zero_grad(set_to_none=True)
            loss = criterion(forward(ix), ytrue[ix].to(device))
            if not torch.isfinite(loss):
                raise ValueError("损失发散，请减小学习率或缩放目标")
            loss.backward()
            opt.step()
            total += loss.item() * len(ix)
        val, _, _ = evaluate(va)
        if not np.isfinite(val):
            raise ValueError("验证损失异常")
        if val < best:
            state = {k: v.detach().cpu().clone() for k, v in net.state_dict().items()}
            best, best_epoch = val, epoch
        curve.append([epoch, total / len(tr), val, opt.param_groups[0]["lr"]])
        notify(f"{key} · 轮次 {epoch}/{c['epochs']}", curve=curve[-100:])
        if epoch - best_epoch >= 8:
            break
    net.load_state_dict(state)
    val, pred, logits = evaluate(va)
    # cuDNN needs a training forward pass to retain the LSTM backward buffers.
    net.train()
    net.zero_grad(set_to_none=True)
    ix = tr[:64]
    x = features[ix].to(device)
    layers = []
    for layer in net:
        before = x[0] if isinstance(x, tuple) else x
        x = layer(x)
        activation = x[0] if isinstance(x, tuple) else x
        values = activation.detach().cpu().numpy().ravel()
        layers.append(
            dict(
                name=str(layer),
                code="output[0][:, -1, :]"
                if isinstance(layer, Last)
                else "nn." + str(layer),
                input=list(before.shape),
                output=list(activation.shape),
                params=sum(p.numel() for p in layer.parameters()),
                activation=np.histogram(values, bins=16)[0].tolist(),
                min=float(values.min()),
                max=float(values.max()),
                mean=float(values.mean()),
            )
        )
    criterion(x, ytrue[ix].to(device)).backward()
    for record, layer in zip(layers, net):
        grads = [
            p.grad.flatten().detach().cpu()
            for p in layer.parameters()
            if p.grad is not None
        ]
        if grads:
            g = torch.cat(grads)
            record["norm"] = float(g.norm())
            record["gradients"] = np.histogram(g.numpy(), bins=16)[0].tolist()
    extra = dict(
        metrics=scores(y[va], pred, bool(labels)),
        layers=layers,
        curve=curve,
        bestEpoch=best_epoch,
        device=str(device),
        gpuMB=torch.cuda.max_memory_allocated() / 1048576
        if device.type == "cuda"
        else None,
    )
    if len(labels) == 2 and len(np.unique(y[va])) == 2:
        from sklearn import metrics
        from models import sampled

        prob = logits.softmax(dim=1).numpy()[:, 1]
        fp, tp, _ = metrics.roc_curve(y[va], prob)
        extra["roc"] = np.c_[fp, tp][sampled(fp)].tolist()
        extra["metrics"]["AUC"] = metrics.roc_auc_score(y[va], prob)
    return (
        extra,
        dict(pre=pre, state=state, architecture=key, inputWidth=d),
        pred,
        lambda: evaluate(te)[1],
    )
