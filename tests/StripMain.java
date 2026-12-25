package com.youssef.socialboost;

import java.nio.file.Files;
import java.nio.file.Paths;

/** Command line access to the metadata remover, for tests only. */
public class StripMain {
    public static void main(String[] a) throws Exception {
        if (!FileKind.detect(new java.io.File(a[0])).equals(a[2])) throw new Exception("wrong type");
        Files.write(Paths.get(a[1]), MetaStrip.strip(Files.readAllBytes(Paths.get(a[0])), a[2]));
    }
}
